# Feature Specification: Treatment Plans

**Feature Branch**: `011-treatment-plans`

**Created**: 2026-09-24

**Status**: Implemented 2026-09-25 — all tasks (T001–T072) complete; server + client tests/lint/build green; merged to `master`.

**Input**: User description: "Treatment plans — implements Spec §11 Module 7 (TreatmentPlan, TreatmentPhase, PlannedProcedure entities; status state machine Draft→Presented→Accepted→In Progress→Completed with Cancelled; business rules 1–10; all treatment-plan, phase and planned-procedure endpoints), the Treatment Plan and Planned Proc. rows of §18 and §21 Treatment Plan edge cases 1–4; covers phases.md Phase 3 "Treatment Plan CRUD", "Treatment phases & planned procedures", "Treatment plan state machine" and "Link procedures to planned procedures". Completing a procedure in an encounter must mark the linked planned procedure completed and advance the plan status. PlannedProcedure also carries `dental_kind` (§11 v1.2, pre-filled from the service). Per §10 rule 7 and §11 rule 11 (v1.2), the patient's odontogram shows open planned procedures of non-draft, non-cancelled plans as planned work — drawn by kind with a dashed primary outline and light fill, distinct from the neutral dashed outline of impacted/unerupted teeth — behind an Existing / Planned / Both view selector remembered per device, with a Planned legend entry; planned items are returned per tooth only to callers with `treatment_plans:read`. Optional P2: "Plan procedure for selected teeth" using the odontogram multi-select from 010a."

**Spec sections implemented**: §11 Module 7 — TreatmentPlan, TreatmentPhase and PlannedProcedure entities (including the v1.2 `PlannedProcedure.dental_kind`), the treatment-plan status state machine, business rules 1–16 (rule 9 as data readiness only — see Deferred; rules 12–16 from v1.3) and every endpoint listed in §11 (`/treatment-plans` POST/GET, `/treatment-plans/:id` GET/PUT, `/treatment-plans/:id/present`, `/accept`, `/cancel`, `/treatment-plans/:id/phases` POST, `/treatment-phases/:id` PUT/DELETE, `/treatment-phases/:id/procedures` POST, `/planned-procedures/:id` PUT/DELETE, `/planned-procedures/:id/complete`); §7 `GET /patients/:id/treatment-plans`, the patient-profile "Treatment Plans (active)" section and the "Treatment Plans" source of the unified timeline; §9 rule 7 and the flow step "Update Treatment Plan (if applicable)" — the `treatment_plan_id` / `planned_procedure_id` links reserved on `Procedure` by 009 become live; §10 rule 7 (v1.2, open planned procedures drawn as *planned*); §18 Treatment Plan and Planned Proc. state machines and the "Treatment Plan Update" step of the primary workflow; §20 Treatment Plans rows (Read: Owner/Admin/Doctor/Assistant/Accountant, Receptionist *summary*; Write: Owner/Admin/Doctor); §21 Treatment Plan edge cases 1–4; §22 acceptance items 13–14 and the "Treatment Plans" acceptance row.

**phases.md items covered**: Phase 3 "Treatment Plan CRUD", "Treatment phases & planned procedures", "Treatment plan state machine", "Link procedures to planned procedures". Retires the 009 hand-off "planned-procedure completion (011, rule 7)" and the 010 hand-offs "planned procedures on teeth and treatment-plan status (011)" and "*planned* work drawn on the chart (§11 rule 11) arrives with 011".

**MVP spec amendment (v1.3, 2026-09-24, applied before planning — constitution I)**: §11 state machine and §18 summary gain the *Completed* → *In Progress* correction (FR-015, rule 15); §11 rule 6 names non-cancelled items; §11 TreatmentPlan gains the acknowledgment method/note, cancellation time/reason and amended-plan link (FR-001, FR-019); TreatmentPhase gains timestamps and soft delete, PlannedProcedure an optional service, a source-item link and soft delete; rules 2–3, 5, 8 are clarified and rules 12–16 added (price lock, encounter link, amendment, correction, receptionist read); endpoints `POST /treatment-plans/:id/amend` and `POST /treatment-phases/:id/procedures/bulk`; §19 treatment-plan indexes.

**Deferred to later features**: generating invoices from a plan (§11 rule 9, §12 `Invoice.treatment_plan_id`, phases.md Phase 4 "Invoice to Treatment Plan linking" — 013; this feature only keeps per-item and plan totals ready for it); uploading a signed acceptance form (documents — 012); sending a plan to the patient by message (014); editing the service catalogue and its dental kinds (013); treatment-plan reports (016).

## Clarifications

### Session 2026-09-24

- Q: When a plan has been presented to the patient (but not yet accepted) and its procedures need changing, who may change them, and how? → A: Once a plan leaves draft, only an Owner/Admin may change its content directly (the 007 booking-override rule), for presented, accepted and in-progress plans alike; doctors change a non-draft plan by creating an amended version. No return-to-draft transition and no approval queue.
- Q: When a procedure that completed a planned item is later cancelled, what happens to the item and its plan? → A: The item reopens (*scheduled* or *planned*) and a completed plan returns to *in progress*; this correction transition is added to the MVP spec (§11 state machine and §18 summary, v1.3) as part of this feature.
- Q: What should a receptionist see of a plan's money, given §20 grants them only a "summary" read of treatment plans? → A: Everything, the same as other readers — the *summary* qualifier makes no difference for treatment plans (no fields are hidden).
- Q: When the amended version of a plan is accepted, what should happen to the original plan? → A: The original's open items are cancelled and the original closes as *completed* if it has at least one completed item, otherwise *cancelled*; until then the original stays fully usable (scheduling, visit links).
- Q: Should cancelled planned procedures count toward a plan's estimated total? → A: No — the estimated total is the sum of the final prices of non-cancelled items only; the v1.3 amendment words §11 rule 6 accordingly.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The doctor builds a treatment plan (Priority: P1)

From the patient profile (or from the visit they are in) the doctor starts a new treatment plan, gives it a title, and organises the work into ordered phases ("Phase 1 — Initial", "Phase 2 — Restorative"…). In each phase they add planned procedures, usually picked from the service list — which pre-fills the name, the estimated price and the dental kind — with an optional tooth and surfaces, a discount, an assigned provider and notes. The plan shows each item's final price and the plan's estimated total, plan-level discount and final total, always up to date. While the plan is a draft, everything can be changed or removed freely.

**Why this priority**: the plan is the object every other story acts on; without it nothing can be presented, completed or drawn.

**Independent Test**: create a plan for a patient, add two phases and three planned procedures (two from services, one standalone), change a discount, remove one item; confirm numbering, item final prices and plan totals after every step.

**Acceptance Scenarios**:

1. **Given** an active patient P, **When** a doctor creates a plan with a title, **Then** the plan is created as *draft* with the next plan number (`TP-00001`, `TP-00002`… per organisation), the doctor as its provider, the doctor's branch, and all totals at zero (rule 1).
2. **Given** the doctor is inside an encounter of P, **When** they create the plan from the visit, **Then** the plan records that encounter as its origin; naming an encounter of another patient is refused.
3. **Given** a draft plan, **When** the doctor adds two phases, **Then** they are numbered 1 and 2 in the order added, start *pending*, and can be renamed, described and re-ordered.
4. **Given** a service "Composite filling" priced 350 with dental kind *filling*, **When** the doctor adds it to phase 1 on tooth 14, surfaces M and O, with a discount of 50, **Then** the planned procedure is *planned* with name "Composite filling", estimated price 350, dental kind *filling*, final price 300; the plan's estimated total rises by 300 (rule 6).
5. **Given** a planned procedure without a service, **When** it is added with a name and an estimated price, **Then** it is accepted; without a name or price, the missing fields are reported.
6. **Given** an item discount greater than its estimated price, a plan discount greater than the plan's estimated total, a tooth number outside the valid permanent/deciduous ranges, surfaces that do not exist on that tooth, or an assigned provider who is not a provider, **When** saved, **Then** each problem is reported on its field and nothing is stored.
7. **Given** a draft plan, **When** the doctor edits any item (service, name, tooth, surfaces, kind, price, discount, provider, notes), removes an item, or removes a phase (after confirming — its items go with it), **Then** the change is stored and totals are recomputed; removing an item that would drop the estimated total below the plan discount is refused until the discount is lowered.
8. **Given** an assistant, receptionist or accountant, **When** they try to create or change a plan, **Then** access is refused (§20).

---

### User Story 2 - The plan is presented, accepted or cancelled (Priority: P1)

When the proposal is ready the doctor marks the plan *presented*. When the patient agrees, the plan is *accepted*, recording how the patient acknowledged it (verbally or signed) — from then on its prices are locked. A plan can be cancelled with a reason at any point before it is completed. Once a plan has left draft, its content can no longer be changed freely: only an Owner or Admin may add, cancel or alter planned procedures and add, alter or remove (empty) phases ("Admin approval", rule 8) — planned procedures are never removed outside draft — and nobody may change the prices of an accepted plan's existing procedures (edge case 1).

**Why this priority**: the state machine is what turns a list of procedures into an agreed commitment with the patient and protects the agreed prices.

**Independent Test**: present, accept (with acknowledgment) and cancel plans; try every refused transition; try content and price edits on a presented and an accepted plan as a doctor and as an admin.

**Acceptance Scenarios**:

1. **Given** a draft plan with at least one non-cancelled planned procedure, **When** a writer presents it, **Then** it becomes *presented* and records when (rule 2); presenting a plan with no items is refused.
2. **Given** a presented plan, **When** a writer accepts it with the patient's acknowledgment (*verbal* or *signed*, optional note), **Then** it becomes *accepted* and records when (rule 3); accepting without an acknowledgment method is refused.
3. **Given** a plan in any state, **When** a transition that the state machine does not allow is requested (accepting a draft, presenting an accepted plan, any change to a completed or cancelled plan), **Then** it is refused with a message naming the plan's current state.
4. **Given** a plan that is draft, presented, accepted or in progress, **When** a writer cancels it with a reason, **Then** it becomes *cancelled*, records when and why, its open planned procedures become *cancelled*, and its completed procedures stay *completed* (edge case 4); cancelling a completed or cancelled plan is refused.
5. **Given** a presented, accepted or in-progress plan, **When** a doctor tries to add or cancel a planned procedure, change an item's service, tooth, surfaces or kind, or add, remove or rename a phase, **Then** it is refused with a message that the change needs Owner/Admin approval; **When** an Owner or Admin makes the same change, **Then** it is stored (rule 8). Outside draft, planned procedures are cancelled, never removed — even by an Owner or Admin.
6. **Given** an accepted or in-progress plan, **When** anyone (including an Owner/Admin) tries to change an existing item's estimated price or discount or the plan discount, **Then** it is refused — prices are locked and a new price means an amended plan (edge case 1). An item an Owner/Admin adds after acceptance is priced when added and locked from then on.
7. **Given** a non-terminal plan, **When** a writer changes its title, description or notes, or an item's notes, **Then** the change is stored without approval.

---

### User Story 3 - Work done in visits completes the plan (Priority: P1)

In a visit, the doctor records a procedure straight from the patient's plan: the procedure form offers the patient's open planned procedures of accepted or in-progress plans, and picking one pre-fills the service, name, tooth, surfaces, dental kind, price and discount. Saving it completes that planned procedure and links the two. The plan moves to *in progress* as soon as its first item is scheduled or completed and to *completed* when every non-cancelled item is done — without anyone touching the plan page. Items can also be scheduled for a date, or marked completed by hand when the work was recorded outside a visit. If the linked procedure is later cancelled, the planned procedure reopens.

**Why this priority**: this is the link between the clinical record and the plan (phases.md "Link procedures to planned procedures", §9 rule 7, §22 item 14); without it plan status would drift from what was actually done.

**Independent Test**: accept a two-item plan; record the first item in an encounter from the plan picker (plan → in progress); record the second (plan → completed); cancel the second procedure (plan → in progress again); schedule and unschedule an item; complete one by hand.

**Acceptance Scenarios**:

1. **Given** an accepted plan of patient P with an open item "Composite filling, tooth 14, M O", **When** the doctor, in an open encounter of P, records a procedure picked from that item, **Then** the procedure is saved linked to the item and its plan, pre-filled from the item (the doctor may still adjust it before saving), the item becomes *completed* with the encounter date as its completion date, its phase becomes *in progress*, and the plan becomes *in progress* (rules 4, 7).
2. **Given** an in-progress plan whose last open item is recorded the same way, **When** saved, **Then** that item, its phase and the plan become *completed* and the plan records when (rule 5).
3. **Given** a procedure that names an item of another patient's plan, of a plan that is draft, presented, completed or cancelled, or an item that is not open (cancelled, or already completed — i.e. linked to another procedure), **When** saved, **Then** it is refused with a message and a reason code (other patient, plan state, not open — checked in that order) and nothing is stored.
4. **Given** an open item of an accepted or in-progress plan, **When** a writer sets its scheduled date, **Then** it becomes *scheduled* and an accepted plan becomes *in progress* (rule 4); clearing the date returns the item to *planned* (the plan stays in progress). Scheduling items of a draft or presented plan is refused.
5. **Given** an open item of an accepted or in-progress plan, **When** a writer marks it completed by hand — optionally naming an existing, non-cancelled, unlinked procedure of the same patient from a visit that is not cancelled, and a completion date that is not in the future (default today) — **Then** it becomes *completed* and the plan advances as in scenarios 1–2.
6. **Given** a completed item linked to a procedure, **When** that procedure is cancelled, unlinked from the item, or its open encounter is cancelled, **Then** the item returns to *scheduled* (if it has a scheduled date) or *planned*, loses its link and completion date, its phase is recomputed, and a completed plan returns to *in progress* and loses its completion time; the change is audited.
7. **Given** a procedure recorded with no plan link, **When** saved — also by a user who may not write treatment plans — **Then** it is stored as today and no plan changes (edge case 3 — standalone procedures stay allowed). Editing a linked procedure without changing its link (e.g. its notes) keeps the item completed; changing or clearing the link requires treatment-plan write access.
8. **Given** a procedure recorded from a planned item on a tooth, **When** its tooth entry is created on the dental chart, **Then** its dental kind is the kind the doctor chose, else the planned item's kind, else the service's kind, else *other*.
9. **Given** a user who may record procedures but may not write treatment plans (a custom role), **When** they open the procedure form, **Then** the plan picker is not offered, and a procedure that names a planned item is refused.

---

### User Story 4 - Plans are easy to find and visible to the right people (Priority: P2)

The patient profile gains a *Treatment plans* section listing the patient's plans — active ones first — with status, progress and final total, and a *New plan* action for writers. A *Treatment plans* page lists the branch's plans with filters. Each plan opens on its own page with its phases and items. The patient timeline shows the patient's plans. Receptionists, whose read is marked *summary* in §20 (b), see plans exactly as other readers do.

**Why this priority**: listing and visibility make the plans usable day to day but do not change what is recorded.

**Independent Test**: create plans for two patients in several states; open a profile, the plans page with filters, one plan page and the timeline as a doctor, an accountant and a receptionist.

**Acceptance Scenarios**:

1. **Given** a patient with plans in several states, **When** a reader opens the profile, **Then** the *Treatment plans* section lists in-progress, accepted, presented and draft plans first, then completed and cancelled ones (collapsed), each with number, title, status, progress (completed / non-cancelled items) and final total.
2. **Given** plans across patients and providers, **When** a reader opens the *Treatment plans* page, **Then** the branch's plans are listed newest first, filterable by status, patient, provider and creation date range, paginated with a total count.
3. **Given** a plan, **When** a reader opens it, **Then** its page shows the plan header (number, title, status, provider, origin visit, dates, acknowledgment, totals, amendment links), its phases in order and their items in order, with the actions the reader's permissions and the plan's state allow — all in a single load.
4. **Given** a patient with plans, **When** a reader with treatment-plan read access opens the timeline, **Then** each plan appears as an item (number, title, status) that can be filtered by type and links to the plan; callers without treatment-plan read access do not see these items.
5. **Given** a receptionist (treatment-plan read marked *summary*), **When** they list or open plans or see them on the timeline, **Then** they see the same plan data as any other reader, prices and totals included, and no write action is offered.
6. **Given** a user with no treatment-plan read access, **When** they request any plan data, **Then** access is refused and the profile section, page and sidebar entry are not shown.

---

### User Story 5 - Planned work appears on the odontogram (Priority: P2)

On the patient's odontogram, open planned procedures of plans that are presented, accepted or in progress are drawn as *planned* work: by dental kind, like existing work, but with a dashed primary outline and a light fill — clearly different from existing work and from the neutral dashed outline used for impacted and unerupted teeth. A view selector switches between *Existing*, *Planned* and *Both*, and the choice is remembered on the device. The legend explains the planned style; each tooth's tooltip names its planned kinds, and its detail panel lists its planned items with a link to their plan. When a planned item is completed in a visit, its planned mark gives way to the drawn existing work.

**Why this priority**: seeing the plan on the teeth is how dentists explain and follow a plan, but the plan is fully usable without it.

**Independent Test**: accept a plan with a crown on tooth 3, a filling on 14 (M, O), an extraction on 17 and a bridge on 29–31; open the chart in each view; complete the filling in a visit and re-open the chart.

**Acceptance Scenarios**:

1. **Given** an accepted plan with an open crown on tooth 3 and an open filling on tooth 14 (M, O), **When** the odontogram is shown in *Both* or *Planned*, **Then** tooth 3 shows a planned crown ring and tooth 14 a planned fill of M and O, both in the planned style; in *Existing* neither is shown.
2. **Given** items of draft or cancelled plans, completed or cancelled items, and items without a tooth, **When** the chart is shown, **Then** none of them is drawn as planned (§11 rule 11).
3. **Given** a tooth that already carries existing work and open conditions, **When** planned work is drawn on it, **Then** existing work and open conditions stay visible and distinguishable, and an impacted or unerupted tooth keeps its own neutral outline, distinct from the planned style.
4. **Given** open planned bridge units on neighbouring teeth of the same arch, **Then** they are joined by a planned connector; a planned extraction shows a planned cross over the tooth; planned kinds with no drawing (scaling, other, none) show a planned marker on the tooth; on a missing tooth only a planned implant or pontic is drawn.
5. **Given** the doctor switches the view to *Planned*, **When** the chart is opened again later on the same device, **Then** *Planned* is still selected; the first view on a device is *Both*.
6. **Given** a tooth with planned items, **When** the reader hovers it, **Then** the tooltip names its planned kinds; **When** the reader selects it, **Then** the detail panel lists each planned item (plan number, name, kind, surfaces, status, scheduled date) with a link to its plan; the legend has a *Planned* entry.
7. **Given** a planned filling on tooth 14 is completed through a visit procedure, **When** the chart is opened again, **Then** tooth 14 shows the existing filling and no planned mark.
8. **Given** a reader of the dental chart without treatment-plan read access, **When** the chart is loaded, **Then** no planned items are returned for any tooth and neither the view selector nor the *Planned* legend entry is shown.

---

### User Story 6 - An accepted plan is amended (Priority: P2)

When the patient wants to change a plan that has already been presented or accepted, the doctor creates an *amended version*: a new draft plan linked to the original, pre-filled with the original's phases and open items. The amendment is edited, presented and accepted like any plan — new prices are allowed there (edge case 1). When the amendment is accepted it replaces the original: the original's open items are cancelled and the original closes.

**Why this priority**: required by §21 edge case 2 and the only way to change an accepted plan without Owner/Admin approval, but a clinic can operate for a while without it.

**Independent Test**: accept a three-item plan, complete one item, amend it, change a price in the amendment, accept the amendment; check both plans.

**Acceptance Scenarios**:

1. **Given** a presented, accepted or in-progress plan, **When** a writer amends it, **Then** a new draft plan (new number) is created for the same patient, linked to the original, with the original's title, phases and open items (service, name, tooth, surfaces, kind, prices, discount, provider, notes — not the scheduled date); completed and cancelled items are not copied, and the original is unchanged.
2. **Given** an amendment in draft, **When** the doctor changes its items or prices, **Then** the changes are stored as in any draft plan.
3. **Given** an amendment is accepted, **Then** the original's open items become *cancelled* and the original becomes *completed* if it has at least one completed item, otherwise *cancelled*; both plan pages show the link to the other.
4. **Given** a plan that already has an amendment which is not accepted or cancelled, **When** a second amendment is requested, **Then** it is refused, naming the pending amendment.
5. **Given** a pending amendment is cancelled, **Then** the original is untouched and can be amended again.
6. **Given** an amendment is pending (draft or presented), **When** the original's open items are scheduled or recorded in a visit, **Then** this works exactly as for any accepted or in-progress plan — the original is not frozen.
7. **Given** an original item is completed while its amendment is pending, **When** the amendment is accepted, **Then** acceptance succeeds and the amendment page (on every load, not only after accepting) names the copied items whose originals were completed meanwhile, so an Owner or Admin can cancel them.
8. **Given** the original was cancelled (or completed) while its amendment was pending, **When** the amendment is accepted, **Then** acceptance succeeds and the original is left as it is.

---

### User Story 7 - Plan a procedure for the selected teeth (Priority: P2 — optional)

With several teeth selected on the odontogram (the multi-select from feature 010), a writer chooses *Plan procedure*: they pick a draft plan of the patient (or start a new one), a phase (or a new one) and a service, and one planned procedure is added per selected tooth in a single step.

**Why this priority**: a convenience for multi-tooth work (e.g. sealants on all molars); every result can also be reached one item at a time through User Story 1.

**Independent Test**: select four molars, plan "Fissure sealant" into a new draft plan, confirm four items with the service's name, price and kind, one per tooth.

**Acceptance Scenarios**:

1. **Given** teeth selected on the odontogram and a user who may write plans, **When** they choose *Plan procedure*, pick a target draft plan (or a new plan with a title), a phase (or a new phase name) and a service, with an optional discount and notes, **Then** one *planned* item per selected tooth is added with the service's name, price and kind, whole tooth (no surfaces), and totals are recomputed.
2. **Given** any item of the request fails validation, **When** submitted, **Then** no planned procedure is added (all-or-nothing) and the problem is reported; a plan or phase created for the request is kept and reused when the user retries, never duplicated.
3. **Given** a user without treatment-plan write access, **Then** the *Plan procedure* action is not offered.

### Edge Cases

- A plan, phase or item of another organisation is never found (not-found, not forbidden). Within an organisation, lists show the caller's branch while a plan opened by its id is found in any branch — the same scoping as encounters (009).
- Inactive or deceased patient: creating or amending a plan is refused; everything else on the patient's existing plans (read, present, accept, edit items, schedule, complete, cancel) stays allowed — a patient may become inactive mid-treatment, and new visits are already blocked by the encounter module (009).
- Concurrent plan creation never produces duplicate plan numbers, and cancelled plans do not free their number.
- A plan whose every item was cancelled is never completed automatically (at least one completed item is needed); it stays in its state and can be cancelled.
- An Owner/Admin cancelling the last open item of an in-progress plan whose other items are all completed completes the plan automatically (rule 5).
- Clearing a scheduled date never moves a plan back from *in progress* to *accepted*.
- Completing an item never needs the plan page: the plan, the phase and the patient profile reflect it the next time they are opened.
- A procedure linked to a planned item that is later edited (tooth, service, price) does not change the planned item; only cancelling, unlinking or cancelling the encounter reopens it.
- Reopening a completed encounter (009) does not change linked planned items.
- Prices shown on an accepted plan are what the patient agreed to, even if the service price changes later; a procedure recorded from a planned item copies the item's price, not the current service price.
- A planned item on a tooth that is later extracted (tooth becomes *missing*) stays open and listed; on the chart only planned implants and pontics are drawn on missing teeth.
- While an amendment is pending, the same planned work may appear twice on the chart (original and amendment) — both marks look the same and the tooth panel names both plans.
- Removing a phase of a non-draft plan is refused, even for an Owner/Admin, while the phase holds any item — outside draft, items are cancelled, never deleted, and completed work can only reopen through its procedure (FR-015).
- A patient may have several plans open at the same time (rule 10); the encounter plan picker groups open items by plan.
- Arabic: every label, status, acknowledgment method, message and legend entry has an Arabic twin; plan numbers, prices and tooth notation stay left-to-right; the odontogram is never mirrored.

## Requirements *(mandatory)*

### Functional Requirements

**Plans, phases and planned procedures**

- **FR-001**: The system MUST store treatment plans with the §11 attributes — patient, branch, provider, optional origin encounter, plan number, title, description, status, estimated total, plan discount, final total, notes, presented/accepted/completed times — plus the patient's acknowledgment (method *verbal* or *signed*, optional note), cancellation time and reason, and an optional link to the plan it amends.
- **FR-002**: Plan numbers MUST be unique, generated in sequence per organisation as `TP-` followed by five zero-padded digits, never reused, and safe under concurrent creation (as patient and encounter numbers; the multi-organisation collision this implies is a shared known limitation — see Assumptions).
- **FR-003**: The system MUST store ordered phases per plan (number, name, description, display order, status *pending*, *in progress* or *completed*) and ordered planned procedures per phase with the §11 attributes: optional service, optional assigned provider, optional tooth and surfaces, optional dental kind, name, estimated price, discount, final price, status (*planned*, *scheduled*, *completed*, *cancelled*), scheduled date, completion date, optional linked procedure, notes, display order.
- **FR-004**: When a planned procedure is created from a service, its name, estimated price and dental kind MUST default from the service and MAY be overridden; without a service, name and estimated price are required.
- **FR-005**: Item final price MUST equal estimated price minus discount (discount between 0 and the estimated price); the plan's estimated total MUST equal the sum of the final prices of its non-cancelled items and its final total the estimated total minus the plan discount (between 0 and the estimated total, so the final total is never negative). Totals MUST be recomputed on every change that affects them. An explicit change that would push the estimated total below the plan discount (lowering an item price, raising an item discount, or removing or cancelling an item in a draft or presented plan) MUST be refused; when items are cancelled in an accepted or in-progress plan (whose discount is locked) or by a cascade (plan cancellation, amendment closure), the plan discount MUST instead be reduced to the new estimated total automatically, and the reduction audited.
- **FR-006**: Tooth numbers MUST follow the dental chart's rules (permanent 1–32, deciduous 51–55, 61–65, 71–75, 81–85), surfaces MUST exist on that tooth, the dental kind MUST be one of the §10 procedure kinds and is only kept when a tooth is set, and an assigned provider MUST be a provider of the organisation.
- **FR-007**: A phase's status MUST be derived from its items: *completed* when it has at least one completed item and all its non-cancelled items are completed, *in progress* when any item is scheduled or completed, otherwise *pending*.

**Lifecycle and change control**

- **FR-008**: Plans MUST follow the §11 state machine: *draft* → *presented* (needs at least one non-cancelled item; records the time) → *accepted* (needs an acknowledgment method; records the time) → *in progress* → *completed*; *draft*, *presented*, *accepted* and *in progress* → *cancelled* (needs a reason; cancels open items; completed items stay). Every other transition MUST be refused with a message naming the current state; the only exception is the automatic correction of FR-015 (*completed* → *in progress*), which this feature adds to the MVP spec's §11 state machine and §18 summary (v1.3).
- **FR-009**: An accepted plan MUST move to *in progress* automatically when its first item is scheduled or completed, and an in-progress plan MUST then move to *completed* automatically, recording the time, as soon as it has at least one completed item and all its non-cancelled items are completed (rules 4–5) — both steps may happen in the same change.
- **FR-010**: In a draft plan, users with treatment-plan write access MUST be able to add, edit, re-order and remove phases and items and change the plan discount; removing a phase removes its items; removing an item that would leave the estimated total below the plan discount MUST be refused.
- **FR-011**: In presented, accepted and in-progress plans, adding, cancelling or changing the service, name, tooth, surfaces or kind of items, adding, renaming, re-ordering or removing phases, and — in presented plans — changing item prices, item discounts or the plan discount (locked altogether once accepted, FR-012), MUST be limited to Owners and Admins (rule 8 — the same owner/admin rule as the booking override of feature 007); outside draft, items are cancelled, never deleted, and a phase can be removed only while it holds no items.
- **FR-012**: In accepted and in-progress plans, the estimated price and discount of every item and the plan discount MUST be locked for everyone (§21 edge case 1); an item added by an Owner/Admin after acceptance is priced when added and locked from then on.
- **FR-013**: In any non-terminal plan, writers MUST be able to change the plan's title, description and notes and an item's notes; in accepted and in-progress plans also an item's assigned provider and scheduled date. Completed and cancelled plans MUST be read-only.

**Link to visits**

- **FR-014**: A procedure saved without a planned-item link, or whose link does not change (including cancelling or re-completing it), MUST need no treatment-plan permission and MUST NOT be refused because of the plan; when an unchanged link's item can no longer be completed (its plan is no longer accepted or in progress, or the item is not open), the save succeeds and the link simply completes nothing. Setting a new or different planned-item link MUST be accepted only when the item belongs to the same patient, its plan is accepted or in progress, and the item is open (*planned* or *scheduled* — a completed item is already linked to its procedure), and only for users who also hold treatment-plan write access; clearing an existing link MUST require that access too. The procedure's plan link MUST be taken from the item. On success the item becomes *completed*, its completion date is the encounter date, the item records the procedure, and FR-007/FR-009 apply.
- **FR-015**: When a linked procedure is cancelled, its planned-item link is removed or changed, or its open encounter is cancelled, the item MUST return to *scheduled* (when it has a scheduled date) or *planned*, lose its link and completion date; its phase MUST be recomputed and a completed plan MUST return to *in progress*, clearing its completion time. **Exception**: when the plan is *cancelled*, or is an original whose amendment has been accepted at any time (FR-020 — whatever the amendment's status is now, and even if the original had completed on its own first), the item MUST become *cancelled* instead (losing its link and completion date) and the plan's status MUST NOT change. A procedure of a cancelled encounter MUST never complete (or re-complete) a planned item, whether through a visit or by hand.
- **FR-016**: Setting a scheduled date on an open item of an accepted or in-progress plan MUST make it *scheduled*; clearing it MUST make it *planned*; a plan never moves back from *in progress* because a date was cleared.
- **FR-017**: Writers MUST be able to mark an open item of an accepted or in-progress plan completed by hand, with a completion date that is not in the future (default today) and optionally an existing non-cancelled, unlinked procedure of the same patient, from a visit that is not cancelled, to link.
- **FR-018**: When a procedure linked to a planned item creates a tooth entry on the dental chart, the entry's kind MUST be the kind chosen on the procedure, else the planned item's kind, else the service's kind, else *other* (extends 010 FR-033).

**Amendments**

- **FR-019**: Writers MUST be able to amend a presented, accepted or in-progress plan: a new draft plan for the same patient, linked to the original, copying its title, phases and open items (all attributes except status, link, completion and scheduled date — scheduling happens again once the amendment is accepted); completed and cancelled items are not copied; a plan may have only one pending (not accepted, not cancelled) amendment at a time.
- **FR-020**: While an amendment is pending, the original MUST remain fully usable (scheduling, visit links, manual completion). When the amendment is accepted and the original is still presented, accepted or in progress, the original's open items MUST become *cancelled* and the original MUST become *completed* if it has at least one completed item, otherwise *cancelled*; an original that already completed or was cancelled meanwhile is left as it is (a pending amendment stays usable either way). The amendment MUST list — on its page, not only in the acceptance response — its copied items whose originals were completed after the amendment was created.

**Reading and visibility**

- **FR-021**: Readers MUST be able to list the branch's plans (filters: status, patient, provider, creation date range; pagination with total), list one patient's plans, and read one plan with its patient summary, provider, origin encounter, phases, items and amendment links in a single request.
- **FR-022**: Callers whose treatment-plan read access carries the *summary* qualifier (the receptionist by default) MUST receive the same plan data as full readers; the qualifier grants read access and hides no fields for treatment plans.
- **FR-023**: The unified patient timeline MUST include one item per plan (number, title, status, link) under its own filterable type, shown only to callers with treatment-plan read access; plan writes MUST refresh the patient profile and timeline immediately.

**Planned work on the odontogram**

- **FR-024**: The dental chart's tooth data MUST include, for each tooth and only for callers with treatment-plan read access, the open items of presented, accepted and in-progress plans of the patient on that tooth (plan id and number, item id, name, kind, surfaces, status, scheduled date).
- **FR-025**: The odontogram MUST draw planned items by kind using the same shapes as existing work (010 FR-037) in a planned style — dashed primary outline and light fill — distinct from existing work, condition colours and the neutral dashed outline of impacted/unerupted teeth; planned extraction as a planned cross, planned bridge units on neighbouring teeth of the same arch joined by a planned connector, kinds without a shape (scaling, other, none) as a planned marker; on a missing tooth only a planned implant or pontic is drawn. Existing work and open conditions MUST stay visible; the drawing is never mirrored.
- **FR-026**: The odontogram MUST offer an *Existing* / *Planned* / *Both* view selector, defaulting to *Both* and remembered per device; the legend MUST include a *Planned* entry; the tooth tooltip MUST name the tooth's planned kinds, and the tooth detail panel MUST list its planned items (plan number, name, kind, surfaces, status, scheduled date) with a link to their plan. The selector and the legend entry MUST be hidden when the caller has no planned data access.
- **FR-027** *(optional P2)*: For writers, the odontogram multi-select MUST offer *Plan procedure*, adding one whole-tooth planned item per selected tooth (from one service) to a draft plan of the patient or a new one, and to an existing or new phase, all-or-nothing.

**User interface, permissions, audit**

- **FR-028**: The client MUST provide: a *Treatment plans* section on the patient profile with *New plan*; a plans list page with filters and pagination and a sidebar entry for readers; a plan page with header, totals, phases and items, dialogs to add/edit phases and items (service picker pre-filling name, price and kind; the 010 tooth-drawing surface picker and kind picker when a tooth is set), and actions — present, accept (acknowledgment dialog), cancel (reason), amend, schedule/clear date, complete, cancel item, remove — offered only when the caller's permissions and the plan's state allow them; a plan card and a *From treatment plan* picker in the encounter's procedure form; all in English and Arabic, using the design-system components only.
- **FR-029**: Access MUST follow §20: reading requires treatment-plan read (the receptionist's *summary* grant counts as read, FR-022), every change requires treatment-plan write, and the Owner/Admin approvals of FR-011; the permission replay covering every guarded route MUST include the new routes.
- **FR-030**: Every plan, phase and item write — including automatic status changes, reversions and amendment closures — MUST be audited with before/after values.
- **FR-031**: Existing behaviour of appointments, encounters (including standalone procedures) and the dental chart MUST remain unchanged except where this specification extends it.

### Key Entities

*Terminology*: "planned procedure" and "item" (or "planned item") mean the same thing throughout this specification.

- **Treatment Plan**: a numbered, titled proposal of care for one patient, created by a provider (optionally from a visit), with a lifecycle (draft → presented → accepted → in progress → completed, or cancelled), the patient's acknowledgment, totals (estimated, plan discount, final) and an optional link to the plan it amends.
- **Treatment Phase**: an ordered stage of a plan (name, description) whose status follows its items.
- **Planned Procedure**: one intended piece of work inside a phase — service, name, optional tooth, surfaces and dental kind, assigned provider, prices (estimated, discount, final), status (planned → scheduled → completed, or cancelled), scheduled and completion dates, and the encounter procedure that fulfilled it.
- **Procedure (existing, 009)**: the record of work performed in a visit; its plan and planned-item links become live.
- **Service (existing, read-only)**: the catalogue entry that pre-fills a planned procedure's name, price and dental kind.
- **Dental Chart (existing, 010)**: gains the planned items per tooth for readers of treatment plans.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A doctor can create a plan with two phases and four planned procedures from the service list and present it in under 3 minutes.
- **SC-002**: In 100% of cases, recording the last open item of a plan in a visit leaves the plan *completed*, and recording the first leaves an accepted plan *in progress*, with no step on the plan page.
- **SC-003**: After every change, 100% of plans show item final prices and plan totals that match the rules in FR-005 exactly.
- **SC-004**: Zero price or discount changes are ever stored on an accepted or in-progress plan's existing items or plan discount, other than the automatic discount reduction of FR-005; zero content changes are stored on a non-draft plan by users other than Owners and Admins.
- **SC-005**: 100% of open planned items of presented, accepted and in-progress plans that have a tooth appear on the odontogram in the planned style the next time the chart is opened, and 100% of items completed through a visit procedure on that tooth appear as existing work instead (items completed by hand simply stop being drawn as planned).
- **SC-006**: Users without treatment-plan read access see no plan data anywhere (profile, timeline, chart); every user with read access, receptionists included, sees the same plan data.
- **SC-007**: A plan page, including all phases and items, opens in under 2 seconds for a plan of 50 items.
- **SC-008**: 100% of plan, phase and item writes (manual and automatic) appear in the audit log, and 100% of new interface text is available in both English and Arabic.
- **SC-009**: Every acceptance check delivered for appointments, encounters and the dental chart keeps passing.

## Assumptions

- "Admin approval" (rule 8) means the change is made by a user holding the Owner or Admin system role — the same rule feature 007 uses for the booking override; no approval queue and no return-to-draft transition are introduced. Presented plans follow the same rule as accepted ones because rule 8 allows free editing of drafts only; a doctor changes a non-draft plan through an amended version (User Story 6) (clarified 2026-09-24).
- Receptionists' *summary* read (§20 (b)) is treated as a full read for treatment plans: the front desk sees prices and totals to discuss payment and, later, to invoice (013). The qualifier stays on the grant (the §20 matrix is unchanged) but filters no fields here; other resources may still give *summary* a meaning of their own (clarified 2026-09-24).
- "Sum of all planned procedure final prices" (rule 6) excludes cancelled items, so the total reflects the work still agreed; the MVP spec v1.3 amendment makes this explicit in rule 6 (clarified 2026-09-24).
- Planned procedures carry no quantity (§11 has none): multi-unit work is entered as one item per tooth or unit.
- The patient's acknowledgment is recorded as a method (*verbal* or *signed*) and an optional note; uploading a signed form belongs to documents (012).
- The plan's provider defaults to the creator when they are a provider; a non-provider creator (e.g. an Owner) must name a provider.
- Plans are branch-scoped like encounters; there is no *own* scope for plans, so doctors read every plan of their branch (§20 grants doctors full read).
- A planned procedure is completed when its linked procedure is saved (procedures are recorded as completed at once in 009), not when the visit is completed; cancelling the visit reopens it.
- The only way back from a completed plan is the correction of FR-015 (its completing procedure was cancelled or unlinked); an original whose amendment has ever been accepted (FR-020) and a cancelled plan are never reopened — FR-015's exception cancels the item instead. Because §11/§18 draw *Completed* as final, this feature amends the MVP spec to v1.3 to record the *completed* → *in progress* correction (constitution I) (clarified 2026-09-24).
- Booking an appointment for a planned item is not linked automatically in this feature; the writer sets the scheduled date. Appointment-to-plan links can be added later without changing this model.
- The whole-mouth dental summary (010) keeps counting existing work only.
- Invoices from plans (rule 9) are delivered with billing (013), which will read the item final prices and plan totals kept here.
- Plan numbers follow the patient/encounter precedent: a per-organisation counter over a globally unique column. This collides once a second organisation exists; it is recorded as a shared follow-up for all three numbers rather than fixed for plans alone.
- Opening a plan is audited as a sensitive read (spec §17: patient records and financial data), as opening an encounter is.
