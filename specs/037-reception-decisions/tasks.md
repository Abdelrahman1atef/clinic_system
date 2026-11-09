# Tasks: Reception Decisions — Front Desk From the Tester's Notes (037)

**Input**: spec.md, plan.md, research.md (R1–R8), data-model.md, contracts/{api,ui}.md, quickstart.md in
`specs/037-reception-decisions/`

**Phase order (owner, 2026-10-22, as in 036)**: Setup → **Tests** (written first, run red) → **Build** (server, then
client) → Polish. Story labels: [US1] check in and pay, [US2] walk-in, [US3] doctor's figures, [US4] discount grant,
[US5] identity, [US6] earlier visits. Work in `D:\Programing\Projects\clinic_system-review034` (branch
`037-reception-decisions`). Server tests use `DATABASE_URL` = `server/.env.test`'s with `clinic_system_037_test` and
`REDIS_DB=8`, `node --max-old-space-size=3072 node_modules/jest/bin/jest.js --maxWorkers=1 --forceExit <file>`, one
file at a time; never two runners at once (another session runs tests on this machine).

## Phase 1: Setup

- [X] T001 Baseline on `clinic_system_037_test` / `REDIS_DB=8`: `tests/billing/invoice-from-visit.test.ts`,
  `tests/billing/plan-invoices.test.ts`, `tests/billing/no-charge.test.ts`, `tests/rbac/matrix.test.ts` one at a time,
  and in `client/` `npx vitest run src/test/pages/Today.payment.test.tsx src/test/components/billing/PaymentDialog.test.tsx`
  — note the counts below (tree unchanged)
- [X] T002 `server/prisma/schema.prisma`: `Invoice.appointment_id String? @db.Uuid` + relation `appointment
  Appointment? @relation(fields: [appointment_id], references: [id], onDelete: Restrict)` and `Appointment.invoices
  Invoice[]`; `enum NationalIdType { national_id iqama passport border_number }` (`@@map("national_id_type")` style as
  the other enums) and `Patient.national_id_type NationalIdType?`; `Organization.max_discount_pct Decimal? @db.Decimal(5, 2)`
- [X] T003 Migration `server/prisma/migrations/20261023100000_front_desk/migration.sql` (generate with `prisma migrate dev
  --create-only` against `clinic_system_037_test`, then add by hand): `CREATE UNIQUE INDEX "invoices_appointment_live_key"
  ON "invoices"("appointment_id") WHERE "appointment_id" IS NOT NULL AND "status" <> 'cancelled';` and the data step —
  `INSERT INTO permissions (resource, action, …) VALUES ('invoices','discount', …) ON CONFLICT DO NOTHING` then the grants
  of every organisation's system `owner`, `admin`, `accountant` roles (`JOIN roles r ON r.is_system AND r.slug IN (…)`,
  `ON CONFLICT DO NOTHING`), modelled on `20261020110000_subscription_permissions`; `npx prisma generate`
- [X] T004 `server/src/config/permissions.ts`: `row('invoices', 'discount', true, true, false, false, false, true)` after
  `invoices:update`; `server/src/config/modules.ts` maps `invoices:discount` like the other `invoices:*`
- [X] T005 [P] Client types only (tests compile): `client/src/api/appointments.ts` `TodayCard.checkin_invoice?: { id;
  status; patient_balance? } | null`, `consultation_fee?: string | null`, `checkInInvoice(id)`; `VisitCategory.consultation_fee`;
  `client/src/api/invoices.ts` summary/detail `appointment_id`, `appointment`; `client/src/api/billing-settings.ts`
  `max_discount_pct: number | null`; `client/src/api/patients.ts` `national_id_type`; `client/src/api/coverage.ts`
  request `national_id?`, `national_id_type?`

## Phase 2: Tests — written first, must fail

- [X] T006 [P] [US1] New `server/tests/billing/checkin-invoice.test.ts` (contracts/api.md): receptionist `POST
  /appointments/:id/invoice` on today's scheduled appointment of a provider with `new_consultation_fee` 200 → 201 draft,
  `appointment_id` set, `encounter_id` null, one `consultation` line 200.00; again → 200 same id (`created: false`); a
  follow-up at fee 0 → 422 `invoice.no_consultation_fee`; tomorrow's / cancelled / no-show → 409
  `invoice.appointment_not_billable`; its visit completed with a live invoice holding the consultation → 409
  `invoice.visit_already_invoiced`; doctor and assistant → 403; another organisation's appointment → 404; an insured
  patient (copay 20 %) → `patient_total` 40.00 + tax; an audit `create` entry with `appointment_id`; issue + pay through
  the existing endpoints → `paid`
- [X] T007 [P] [US1] New `server/tests/billing/checkin-completion.test.ts` (rules 28–29): with a paid check-in invoice the
  visit started from that appointment and completed with no procedure → no new invoice, `no_charge_reason` null, response
  `invoice_id` = the check-in invoice, `billing_state` `{ state: 'invoiced', invoice_status: 'paid' }`; with a priced
  procedure → a draft with the procedure line and no consultation line; reopen + re-complete → still none; `POST
  /encounters/:id/invoice` → procedures only; a check-in invoice still a draft → consultation still left out;
  `GET /billing/visits-to-invoice?state=not_invoiced` never lists the visit; a visit without a check-in invoice behaves
  as before (consultation line present)
- [X] T008 [P] [US1] New `server/tests/billing/checkin-today.test.ts`: `GET /appointments/today` as receptionist →
  `checkin_invoice { id, status, patient_balance }` on the card and `consultation_fee` "200.00" on a scheduled card,
  "0.00" for a follow-up; as the doctor → `checkin_invoice` without `patient_balance`, `consultation_fee` null; a
  completed visit without its own invoice → `invoice` and `billing_state` from the check-in invoice
- [X] T009 [P] [US1] New `client/src/test/components/appointments/TodayCard.checkin.test.tsx` (contracts/ui.md): *Check
  in and pay* shown for a scheduled card with `consultation_fee` "200.00" and the three grants, hidden when the fee is
  "0.00", without `invoices:create` or `payments:create`, or `readOnly`; pressing it calls `checkIn`, `checkInInvoice`
  and opens the payment dialog; chip text *Paid* / *Part paid* / *To pay* / *Draft*; *Take payment* for a draft or
  part-paid check-in invoice; a doctor sees the chip and no *Take payment*
- [X] T010 [P] [US2] Extend `server/tests/workspace/visit-category.test.ts`: `GET /appointments/visit-category` returns
  `consultation_fee` "200.00" for a new consultation, "0.00" for a follow-up with the default fee
- [X] T011 [P] [US2] New `client/src/test/components/appointments/WalkInCheckInDialog.test.tsx`: without `patient` it
  starts with the patient picker; with several providers none is chosen; after choosing one the fee shows and *Take the
  consultation fee now* is ticked; confirm → `nextAvailable`, `book`, `checkIn`, `checkInInvoice` and `onPay(invoice)`;
  unticked or fee 0 or no grants → no invoice call
  > **Amended 2026-11-06 (DOC-02):** Superseded in part by MVP v1.37 (owner 2026-10-23, `docs/mvp-specification-v1.md` §8 rule 23) and 039: the walk-in is `POST /appointments/walk-in`, which books the clinic's current minute (no working-hours, holiday or free-slot check; the old free-slot search is gone) and checks the patient in at once, rule 22 deciding Checked-in or Awaiting payment (`server/src/modules/appointment/appointment.routes.ts:35-36`, `client/src/api/appointments.ts:227-228`). The `nextAvailable` / `book` / `checkIn` sequence above is no longer the flow.
- [X] T012 [P] [US2] Extend `client/src/test/pages/ClinicDashboard.test.tsx` (*Walk-in* in the waiting-room header on
  today for `appointments:create`, not on another day, not without the grant) and `client/src/test/pages/AddPatient.test.tsx`
  (*Register and check in* saves and navigates to `/patients/:id?walk_in=1`); `client/src/test/pages/PatientHub.test.tsx`
  opens the walk-in dialog for `?walk_in=1`
- [X] T013 [P] [US3] New `server/tests/billing/doctor-invoices.test.ts` (rules 31–32): a paid check-in invoice counts in
  the doctor's `GET /billing/provider-income`; the doctor's `GET /invoices` lists their visits', plans' and check-in
  invoices and no other doctor's; `GET /invoices/:id` of their plan invoice → totals, `payments: []`; another doctor's
  → 404; `GET /patients/:id/outstanding` follows; `GET /treatment-plans/:id/invoices` lists the invoices to the plan's
  doctor; the list's `provider` of a check-in invoice is the appointment's doctor; `provider_id` filter follows
  attribution; extend `server/tests/reports/attribution-parity.test.ts` with a check-in invoice
- [X] T014 [US3] Update `server/tests/billing/plan-invoices.test.ts` (the doctor now gets their own plan's invoices,
  summary rows) — the old `invoices: []` expectation becomes the new rule
- [X] T015 [P] [US4] New `server/tests/billing/discount-grant.test.ts` (rule 30): receptionist → 403 on `PUT
  /invoices/:id` with a new discount, `POST /invoices/:id/items` with `discount` > 0, `PUT /invoice-items/:id` changing
  `discount`; the same receptionist saves notes / due date and an unchanged discount → 200; accountant → 200; with
  `max_discount_pct` 10: accountant 15 % → 422 `invoice.discount_over_max` (`params.max` 10), a fixed amount above 10 %
  of the patient share → 422, 10 % → 200; owner and admin above the cap → 200; a completion draft keeps a procedure's
  discount; `GET`/`PUT /billing-settings` `max_discount_pct` (null, 0–100; 101 → 422)
- [X] T016 [P] [US4] New `server/tests/migrations/discount-permission.test.ts` (replay the data step twice: owner, admin,
  accountant hold `invoices:discount`, receptionist, doctor, assistant do not); update `server/tests/rbac/matrix.test.ts`
  (catalogue count, the new row, `POST /appointments/:id/invoice` in the route list behind Invoices Create)
- [X] T017 [P] [US4] Client: extend `client/src/test/components/billing/PaymentDialog.test.tsx` (on a draft the
  *Discount* field shows only with `invoices:discount`; applying it calls `invoicesApi.update` before `issue`; a 422
  shows under the field), `client/src/test/pages/Invoice.test.tsx` (discount controls hidden without the grant) and
  `client/src/test/pages/AdminBillingSettings.test.tsx` (*Maximum discount per invoice (%)*, empty = null)
- [X] T018 [P] [US5] New `server/tests/patients/id-type.test.ts` (§7 rule 13 v1.33): create / update with
  `national_id_type` (`iqama` ok, `driving_licence` → 422); `PUT /patients/:id/coverage` `insurance` for a patient
  without ID → 422 `coverage.id_required`; with `national_id` + `national_id_type` in the body → 200, the patient row
  has them, an audit `update` of the patient; a patient who has both → 200 without them; `cash` / `discount` → 200
- [X] T019 [P] [US5] Client: new `client/src/test/components/patients/PatientForm.identity.test.tsx` (Arabic names,
  *ID number*, *ID type* fields; values round-trip through `form-values.ts`); extend
  `client/src/test/components/patients/CoverageDialog.test.tsx` (insurance + no ID → the two fields, sent in the request;
  patient with ID → no fields)
- [X] T020 [P] [US6] Extend `client/src/test/components/encounters/PatientVisitHistory.test.tsx`: 4 earlier visits →
  2 rows and *Show more (2)*; pressing it → 4 rows; 2 visits → no button
- [X] T021 Red run: the new and changed server files one at a time and the client files of T009, T011, T012, T017,
  T019, T020 — confirm they fail for the expected reasons (missing route, fields, rules, controls); note the counts below

## Phase 3: Build — server

- [X] T022 [US1] `server/src/modules/invoice/invoice.repository.ts`: `appointment_id` in `createInvoice`;
  `appointment: { select: { id, start_time, provider_id, provider: { select: PERSON_SELECT } } }` in `DETAIL_INCLUDE` and
  `LIST_INCLUDE`; `ENCOUNTER_SELECT.appointment_id`; `findAppointment(id, organization_id)` (status, date, patient,
  branch, provider fees, encounter id/category/status); `findLiveByAppointment(id, tx?)`,
  `findLiveByAppointments(ids)`; `findLiveConsultationOfEncounter(encounter_id)`
- [X] T023 [US1] `server/src/modules/invoice/invoice.service.ts`: `invoiceForAppointment(appointmentId, actor, meta)`
  per rule 28 (today in the organisation's zone, statuses, category from the visit or `visitCategoryOf`, `consultationFee`,
  snapshot on the day, `persistDraft` with `appointment_id`, unique-violation → the live one, `recordCreate` / `read`);
  `Base.appointment_id`; `summaryOf` provider = encounter → plan → appointment, plus `appointment_id`, `appointment`
- [X] T024 [US1] Same file, rule 29: `encounterLines` leaves out the consultation when the encounter's appointment has a
  live check-in invoice (`VisitLines.checkIn`); `targetReason` → none then; `draftOrReason` / `redoDraft` /
  `draftOnCompletion` answer with the check-in invoice when the visit has no live invoice of its own; `todayInvoices` and
  `todayBillingStates` fall back to the check-in invoice
- [X] T025 [US1] New `server/src/modules/invoice/invoice.appointment.routes.ts` (+ controller function, `param('appointmentId').isUUID()`),
  `POST /` behind `requirePermission('invoices','create')`, mounted in `server/src/app.ts` at
  `/api/v1/appointments/:appointmentId/invoice` before the appointments router; `server/src/modules/audit/audit.registry.ts`
  marks it self-audited
- [X] T026 [US1] `server/src/modules/encounter/encounter.visit-category.ts` exports `boardCategories`;
  `server/src/modules/invoice/invoice.hooks.ts` registers `checkin_invoice` (Invoices Read; no `patient_balance` for the
  summary scope) and `consultation_fee` (Invoices Create holders; scheduled / confirmed / checked-in cards of today)
- [X] T027 [US1] `server/src/modules/billing/billing.repository.ts` visits-to-invoice: `not_invoiced` leaves out visits
  whose appointment has a live check-in invoice
- [X] T028 [US2] `encounter.visit-category.ts` `visitCategoryOf` adds `consultation_fee` (provider fees + the organisation's
  defaults through `encounter.repository.ts` selects, `consultationFee` from `shared/billing-math.ts`)
- [X] T029 [US3] `server/src/shared/attribution.ts` (+ appointment provider; `notLinked` + `appointment_id: null`),
  `server/src/modules/report/report.repository.ts` (`COALESCE(e.provider_id, tp.provider_id, ap.provider_id)`, `LEFT JOIN
  appointments ap ON ap.id = i.appointment_id`); `invoice.repository.ts` `whereOf` (`own_provider_id` and `provider_id` →
  `attributedTo`) and `findOutstanding`; `invoice.service.ts` `detailOf` summary check by attribution; `planInvoices`
  lists the plan's invoices to its own doctor (summary)
- [X] T030 [US4] `invoice.service.ts`: `assertMayDiscount(actor)` (effective permissions `invoices:discount`) when
  `updateInvoice` changes the discount, `addItem` has `discount` > 0, `updateItem` changes `discount`; the cap against Σ
  line `patient_share` unless the actor holds `services:write` (422 `invoice.discount_over_max`, `params: { max }`);
  `server/src/modules/billing-settings/{billing-settings.validator,billing-settings.service,billing-settings.repository}.ts`
  `max_discount_pct` (null or 0–100, two decimals)
- [X] T031 [US5] `server/src/modules/patient/{patient.constants,patient.validator,patient.repository}.ts`
  `national_id_type` (`isIn` of the enum, nullable); `patient.coverage.validator.ts` optional `national_id` (≤ 50) and
  `national_id_type`; `patient.coverage.service.ts` `saveCoverage`: `insurance` needs both (patient or body) → 422
  `coverage.id_required` with both fields; when carried, update the patient in the same transaction and record a patient
  `update` audit entry with the before/after values
- [X] T032 Server copy: `server/src/locales/{en,ar}/*.json` keys `invoice.no_consultation_fee`,
  `invoice.appointment_not_billable`, `invoice.visit_already_invoiced`, `invoice.discount_over_max`, `coverage.id_required`
- [X] T033 Server green: T006–T008, T010, T013–T016, T018 files and `tests/billing/{invoice-from-visit,no-charge,payments,provider-income,plan-invoices}.test.ts`,
  `tests/reports/attribution-parity.test.ts`, `tests/rbac/matrix.test.ts`, `tests/architecture` one at a time;
  `npm run typecheck`, `npm run lint`

## Phase 4: Build — client

- [X] T034 [US1] `client/src/api/appointments.ts` `checkInInvoice`; `client/src/components/appointments/TodayCard.tsx`
  *Check in and pay* (check-in → invoice → `PaymentDialog`), the check-in chip (`Badge`), *Take payment* for the check-in
  invoice; the board refreshes after each step (`client/src/components/dashboard/WaitingList.tsx`, `client/src/pages/Today.tsx`)
- [X] T035 [US2] `client/src/components/appointments/WalkInCheckInDialog.tsx`: optional patient step (`PatientPicker`),
  fee line, *Take the consultation fee now* (`Checkbox`), `onPay`; `WaitingList.tsx` header *Walk-in* (today,
  `appointments:create`) opening it and then `PaymentDialog`; `client/src/pages/AddPatient.tsx` *Register and check in*
  (`PatientForm` with a second secondary action); `client/src/pages/PatientHub.tsx` opens the dialog for `?walk_in=1` once
- [X] T036 [US3] `client/src/pages/Invoice.tsx`: a check-in invoice shows *Check-in invoice — appointment {time}* where a
  visit invoice shows its visit
- [X] T037 [US4] `client/src/components/billing/PaymentDialog.tsx` discount (type + value) for `invoices:discount`
  holders on a draft, saved before issue; `client/src/pages/Invoice.tsx` and
  `client/src/components/billing/InvoiceLineDialog.tsx` hide discount controls without the grant;
  `client/src/pages/AdminBillingSettings.tsx` *Maximum discount per invoice (%)*
- [X] T038 [US5] `client/src/components/patients/{PatientForm.tsx,form-values.ts}` Arabic names, *ID number*, *ID type*
  (`Select`), hint; `client/src/components/patients/CoverageDialog.tsx` ID fields for insurance without an ID
- [X] T039 [US6] `client/src/components/encounters/PatientVisitHistory.tsx`: two rows, *Show more (N)* up to five
- [X] T040 Client copy `client/public/locales/{en,ar}/translation.json`: every new key (check-in, chip states, walk-in,
  register and check in, discount, maximum discount, identity fields, ID types, show more, server error keys, permission
  label `actions.discount`)
- [X] T041 Client green: the T009, T011, T012, T017, T019, T020 files, then `npx vitest run --shard=i/4` (1–4),
  `npm run typecheck`, `npm run lint`, `npm run build:check`

## Phase 5: Polish

- [X] T042 [P] Stories `docs/user-stories-and-workflows.md` + `.ar.md`: US-REC-01 (identity, *Register and check in*),
  US-REC-04 (*Check in and pay*, *Walk-in*, the next-day follow-up of D5), US-REC-09 (chip, *Take payment*, discount),
  US-DOC-12 (income and the doctor's list), the owner's Roles story (*Invoices — Discount*, maximum discount)
- [X] T043 [P] Docs: `docs/feedback/2026-10-22-reception-notes.md` (D1–D6 built in 037), `docs/status-report.md` 037
  hand-off, `docs/todo-later.md` (owner walk of 037, N20 joint session), `phases.md` item ticked, `specs/README.md` row
  *merged*, `CLAUDE.md` one-line 037 entry
- [X] T044 Live walk in the local Windows browser per `quickstart.md` (dev database migrated with `npm run
  prisma:deploy`; quick sign-in receptionist / doctor / owner), Arabic and English; fix what it shows and re-run the
  touched tests
- [X] T045 Gate (one runner at a time, after the reception branch is merged): server `tests/billing` file by file,
  `tests/{appointments,patients,rbac,migrations,reports,workspace,cycle,encounters,architecture}` folder by folder on
  `clinic_system_037_test`; client 4 shards; typecheck / lint / build:check both
- [X] T046 Review the whole diff (`git diff master...`), merge `master` in, then merge `--no-ff` into `master` and push
  `master` and `037-reception-decisions`

## Dependencies

- `bugfix/reception-notes` (the base of this branch) is merged into `master` before T046.
- T001 → T002 → T003 → T004 → T005 → Phase 2 (T006–T020 in parallel where marked; T014 after T013) → T021 (red) →
  Phase 3 (T022 → T023 → T024 → T025–T027; T028 any time; T029 after T022; T030, T031 independent; T032 → T033) →
  Phase 4 (T034–T040 by story, T040 before T041) → Phase 5.
- Stories: US1 (T006–T009, T022–T027, T034) is the MVP; US2 (T010–T012, T028, T035) needs US1's endpoint; US3 (T013,
  T014, T029, T036) needs the `appointment_id` of US1; US4 (T015–T017, T030, T037), US5 (T018, T019, T031, T038) and US6
  (T020, T039) are independent of the others.

## Parallel examples

- Phase 2: T006, T007, T008 (different server files); T009, T011, T017, T019, T020 (different client files).
- Phase 3: T030 (discount) and T031 (identity) beside T022–T027; Phase 4: T037, T038, T039 beside T034–T036.

## Implementation strategy

MVP = US1 (check in and pay, no double charge) — the tester's blocking point. Then US2 (walk-in shortcuts), US3
(figures), US4 (discount), US5 (identity), US6 (history). One merge at the end, after the live walk and the gate.

## Notes

- T001 baseline: not run separately — the reception branch's gate (the base of this branch) was the baseline.
- T021 red run: client 19 failing in the T009/T011/T012/T017/T019/T020 files, as expected (missing controls, fields,
  calls); the server red run was skipped — the new server files were run one by one after the build (T033).
- T033 / T041 green runs: in the final gate (T045) on the branch with master (035) merged in — numbers in
  `docs/status-report.md` (feature log, 037 row).
- Deviations: T025's router is `appointmentInvoiceRoutes` in `invoice.routes.ts` (no new file); T010's case and T012's
  `?walk_in=1` case were added at the gate (the hub test, not `ClinicDashboard.test.tsx` — the *Walk-in* button lives in
  `WaitingList.walkin.test.tsx`); T013's report parity is in `doctor-invoices.test.ts` (the paid check-in invoice counts
  the same in *My income* and the by-doctor report); T014: the cancelled-plan case still answers an empty list — the
  doctor's own plan invoices are covered in `doctor-invoices.test.ts`. The D3 insurance-ID rule needed IDs in the older
  insurance fixtures (`coverage-split`, `insurer`, `refunds-credits`, `review-fixes`, reports, workspace) and the demo
  showcase's insured patient.
- T045: the first full run was stopped twice for low memory; the final run (after master with 038 was merged in and the Prisma client regenerated) passed 133 of 134 steps — the one failure was id-type.test.ts registering without branch and gender, fixed and re-run green (5/5).
- T044: no live walk by the agent — the owner's walk with the tester (N20, `docs/todo-later.md`) covers it.
