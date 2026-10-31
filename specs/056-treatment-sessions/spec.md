# Feature 056 — Treatment sessions

**Branch**: `056-treatment-sessions` · **Lane**: 3 (H1 §11 + §8 + §9; H4 the consultation fee of a session visit) ·
**Status: APPROVED by the owner 2026-10-30 ("all three specs approved"), including its "Decided by the planner" list** (owner, 2026-10-30: «لن أبدأ كتابة الأكواد أو
تغيير النظام قبل اكتمال المواصفات ومراجعتها»). Next free MVP version at merge. Order: 054 → **056** → 057 → 058.

**Source**: the owner's analysis `docs/feedback/2026-10-30-treatment-sessions-followup-billing.md` (§4.2, §4.3, §4.7, §5.3,
§8, §9.3 TreatmentSession, §10 TR-001–TR-003, TR-009, §13.1) and the owner's decisions of 2026-10-30 (#4, #7, #10, #11 below).

## Owner decisions that bind this spec (2026-10-30, verbatim)

| # | Decision |
|---|---|
| 4 | «الجلسة الإضافية دون تكلفة تحتاج السبب الطبي فقط، دون Financial Approval.» |
| 7 | «عدد الجلسات تقديري وقابل للتعديل بواسطة الطبيب، مع تسجيل كل تغيير في Audit Log.» |
| 10 | «Treatment Session هي زيارة مرتبطة بالخطة، مع ترقيم تلقائي مثل Session 2 of 3. لا يُطلب من الطبيب ملء سجل إضافي منفصل.» |
| 11 | «الخطط المقبولة القديمة تستمر بنظام Per Session دون تغيير أو إعادة تسعير.» |
| note | «الموافقة الطبية، وموافقة المريض، والاعتماد المالي تظل ثلاثة أحداث منفصلة.» |

## Today (v1.53) — what exists

Treatment plans with phases and planned procedures (§11); a visit's procedure may name a planned procedure and completes it
(§11 rules 7, 13, 15); plan invoices (§12 rule 21). There is **no session concept**: no expected number of visits, no link from
a visit to "its" plan, no session numbering, and a return visit for the plan outside the follow-up window is charged a **new
consultation** at check-in (§9 rule 23) — the document's §13.5 says a treatment visit must not create a consultation fee.

## User stories

- **US1 (P1)** The doctor sets *Expected sessions: 3* on the plan (create, present, accept or later). The plan shows
  *Sessions 1 of 3 done · 1 booked*.
- **US2 (P1)** From the plan, *Book session* opens the booking dialog filled with the patient, the plan's doctor and the plan;
  the appointment shows *Session 2 of 3 — TP-2026-00012* in the calendar, the Today board and the appointment dialog.
- **US3 (P1)** A booked session arrives: no consultation fee is charged (visit category **treatment session**); the doctor's
  *Open visit* opens a visit already linked to the plan — nothing extra to fill in (#10). The visit header reads
  *Session 2 of 3*.
- **US4 (P1)** A visit that was not booked as a session becomes one by itself when the doctor records a procedure linked to
  a planned procedure of the plan (the existing link), or with one click *Session of TP-…* in the visit's *Treatment plan*
  section.
- **US5 (P2)** The doctor needs a 4th session: *Expected sessions* 3 → 4 with a **medical reason** (required when raising
  the number after acceptance); no financial step when it costs nothing (#4); every change is in the audit log (#7) and the
  latest reason shows on the plan.
- **US6 (P2)** A session is cancelled, is a no-show or is moved: the plan keeps it in its list with that state, keeps its
  remaining procedures, and the session numbers of the live visits close up (cancelled ones are not counted).

## Functional requirements

- **FR-001 Expected sessions**: `treatment_plans.expected_session_count` (smallint NULL, 1–50; NULL = not estimated). Set by
  a Treatment Plans Write holder with the plan's scope (the doctor on their own plans; Owner/Admin on any). Raising it on an
  Accepted / In-progress plan needs `reason` (3–300 chars); lowering or setting before acceptance needs none. Stored with
  `session_count_reason`, `session_count_changed_at`, `session_count_changed_by` (the latest); every change audited with
  before / after / reason (#7). It never changes the plan's prices, status or completion (TR-003; cost → 057 / 058).
- **FR-002 Link**: `appointments.treatment_plan_id` and `encounters.treatment_plan_id` (nullable FKs). A plan link is allowed
  only for a plan of the same patient that is Accepted or In progress (not draft, presented, completed, cancelled), and for
  the appointment's provider = any doctor (the plan's doctor or another — a referral; not restricted).
  - Booking (`POST /appointments`, `PUT /appointments/:id` while not arrived) takes `treatment_plan_id`.
  - Opening a visit from an appointment copies its `treatment_plan_id` to the encounter.
  - Recording a procedure that names a planned procedure (§11 rule 13) sets the encounter's `treatment_plan_id` when it is
    still NULL (the first plan wins; work from a second plan in the same visit is allowed and stays linked through its
    procedures only).
  - `PUT /encounters/:id/treatment-plan` `{ treatment_plan_id | null }` on an In-progress visit (Encounters Update with
    scope): link or unlink by hand. Unlinking is refused while the visit has procedures linked to that plan.
- **FR-003 Sessions list and numbering (computed, nothing stored)**: a plan's sessions = its linked encounters that are not
  cancelled, ordered by visit date and start, numbered 1…n, plus its linked appointments that have not arrived (booked
  sessions, after them) and — shown greyed — its linked appointments that are cancelled or no-show. Label *Session k of N*
  where N = max(expected, live sessions). Session state is read from the appointment / encounter: Booked, In progress,
  Completed, Cancelled, No-show (a moved appointment keeps its link and just shows its new date). No new state machine.
- **FR-004 Visit category `treatment_session`**: `VisitCategory` += `treatment_session` (own enum migration). An arrival of an
  appointment linked to an Accepted / In-progress plan (and an encounter linked to one without an appointment) is a
  `treatment_session`: **no consultation fee** (§12 rule 14 — `feeFor` answers 0 / no consultation line; the check-in gate
  of §8 rule 22 lets it in), it **never anchors and never uses** a follow-up (054 FR-001/004; document TR-009). Procedures
  of the visit are billed as today (per item / plan invoice) — 057 decides fixed-price plans. With 054 merged, the category
  is fixed at the arrival like the others.
- **FR-005 Plan read**: `GET /treatment-plans/:id` gains `expected_session_count`, the session-count reason fields and
  `sessions: [{ number|null, state, appointment: {id,date,start_time}|null, encounter: {id,encounter_number,status}|null,
  provider, procedures: [{id,name,tooth_number,status}] }]`; the card fields of the Today board and the appointment read gain
  `plan_session: { plan_id, plan_number, number, of } | null`.
- **FR-006 Client**: plan page *Sessions* card (expected + edit dialog with reason, the list, *Book session*); booking dialog
  plan picker (the patient's Accepted / In-progress plans, pre-filled from *Book session*); appointment dialog, Today card
  and waiting table chip *Session 2/3*; visit header chip and the *Treatment plan* section's *Session of TP-…* toggle;
  walk-in dialog: when the patient has an open plan with the chosen doctor, *This is a session of TP-…* (default off);
  every string en + ar; help topic `treatment_sessions`.
- **FR-007 Migration** `<ts>_treatment_sessions_enum` (`VisitCategory` += `treatment_session`) then `<ts>_treatment_sessions`
  (columns above, indexes `(treatment_plan_id)` on both tables; data step: `encounters.treatment_plan_id` backfilled for
  visits whose live linked procedures belong to exactly **one** plan; appointments untouched; categories of past visits
  untouched (#11 — nothing re-priced). Rollback file; replay test.
- **FR-008 Permissions**: no new pair. Expected sessions / link = Treatment Plans Write (scope); booking a session =
  Appointments Create (the desk books them); the visit link = Encounters Update (scope). §20 note only.

## Success criteria

- **SC-001** The document's root-canal example (§4.2): consultation day 0, sessions day 3 / 8 / 15 booked from the plan, check-up
  day 22 → three visits labelled *Session 1/2/3 of 3*, none charged a consultation fee, the day-22 check-up decided by 054.
- **SC-002** Raising 3 → 4 after acceptance without a reason → 400; with one → saved, audited, shown; prices unchanged.
- **SC-003** A cancelled session leaves the remaining numbers 1…n without a gap; a no-show stays listed, uncounted.
- **SC-004** Old plans and old visits read exactly as before (no session numbers invented for visits with procedures of two
  plans; no category or invoice changed).

## Decided by the planner — please confirm at review

1. Session visits charge **no consultation fee** (FR-004) — even outside the follow-up window. (Document §13.5.)
2. Any doctor may hold a session of another doctor's plan (referral) — FR-002.
3. *Expected sessions* is optional (NULL allowed); the label then reads *Session 2* without *of N*.
4. The reason is required only when **raising** the number after acceptance.

## Out of scope

Prices, payment schedules, extra cost (057, 058); a separate session record the doctor fills in (#10 forbids it); scheduling
all sessions at once (book them one by one from the plan).

## Owner review 2026-10-31

The owner's decisions, verbatim:

- «Treatment session no-charge reason: إضافة سبب مستقل TREATMENT_PLAN_SESSION وربطه بالخطة والجلسة» — the existing `NoChargeReason.treatment_session`
  (the project's lowercase name) already is that independent reason; it is read through the visit's `treatment_plan_id`. Built: `GET /encounters/:id/consultation`
  answers `session { plan_id, plan_number, number, of }` and the visit's services card shows *Treatment session - TP-… - Session 2 of 3 planned*.
- «عرض رقم الجلسة تلقائيًا مثل Session 2 of 3 planned، دون إدخال يدوي من الطبيب» — wording: en *Session 2 of 3 planned* / ar «الجلسة 2 من 3 مخططة»;
  *Session 2* when there is no estimate (labels, the Today chip and the visit header).
- «رقم الجلسة المنفذة يجب أن يعكس ترتيبها الفعلي؛ عدد الجلسات المخطط يظل قابلًا للتعديل؛ إكمال الجلسة لا يعني اكتمال الخطة؛ لا يجوز أن يؤدي تغيير العدد المتوقع إلى
  إعادة ترقيم الجلسات السابقة» — numbers are computed from the live visits and appointments only; test: changing `expected_session_count` (raised, lowered below the live
  count, cleared) keeps the earlier numbers.
- «Desk did not select plan: لا يفرض النظام Consultation Fee ولا يعفي منها تلقائيًا. تظل الزيارة Pending Classification حتى يحدد الطبيب طبيعتها ويربطها بالخطة أو يصنفها كشفًا جديدًا.»
  Confirmed: «لا تُفرض Consultation Fee؛ لا يُمنح إعفاء تلقائي؛ لا تصدر فاتورة كشف؛ يجب على الطبيب ربط الزيارة بالخطة أو تصنيفها كـ New Consultation».

### Pending classification (new FR-012)

- Scope (planner): only when the arriving patient has an Accepted / In-progress plan and the appointment is not linked to one; any other arrival follows 054.
- `VisitCategory.pending_classification` (in the 056 enum migration): fixed at the arrival on the appointment and copied to the visit. The 039 gate passes it (fee 0), no
  check-in invoice, no entitlement and no redemption (the 054 records are cleared for it).
- The doctor classifies in the visit (`PUT /encounters/:id/classification`, Encounters Update): `{ as: 'treatment_session', treatment_plan_id }` links the plan to the visit and
  the appointment and sets `treatment_session`; `{ as: 'consultation' }` runs the 054 rules under the arrivals lock (`decideByRule`), dated by the arrival day, and writes the
  entitlement or redemption; the fee is then billed on the visit (052). Two classifications at once decide once (the second: 409 `encounter.not_pending_classification`).
- `POST /encounters/:id/complete` on a pending visit: 409 `encounter.classification_pending`.
- UI: a *Pending classification* chip on the Today card and board row (the follow-up chip slot), and in the visit the warning with one button per open plan and *New
  consultation or follow-up*.
- Tests: `tests/treatment-plans/pending-classification.test.ts` (pending -> each outcome, the unchanged cases, the concurrency case).
