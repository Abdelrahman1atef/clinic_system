# Tasks — 056 Treatment sessions

**Input**: [spec.md](./spec.md), [plan.md](./plan.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts.md](./contracts.md).
Lane 3 (merge only on the owner's "merge"). Tests first, seen failing. One test process on the machine (check before every run); heavy
server folders one file per process. Format: `- [ ] T### [P] [US#] what — paths`.

## Phase 1 — Setup
- [ ] T001 Branch `056-treatment-sessions` holds 054 (merged in); conflict check against `origin/master` (AGENTS §2)
- [ ] T002 MVP amendment in `docs/mvp-specification-v1.md` (next version): §8 `Appointment.treatment_plan_id`; §9 `Encounter.treatment_plan_id`
      + rule 23 note (`treatment_session` never anchors / uses a follow-up); §11 `TreatmentPlan.expected_session_count` + `session_count_*` +
      rules (sessions computed, reason when raising after acceptance, link rules); §12 rule 14 (a session has no consultation fee) and rule 27
      (`treatment_session` system reason); §19 columns + indexes; §20 note (no new pair; the desk's plan picker relies on the Receptionist's plan read, §11 rule 16); §21 Treatment Plans rows; §22 step; planner additions to confirm: system reason `treatment_session`, Today stat `treatment_sessions`

## Phase 2 — Foundational (blocks every story)
- [ ] T003 Migration `<ts>_treatment_sessions_enum` (`ALTER TYPE "VisitCategory" ADD VALUE 'treatment_session'`; `ALTER TYPE "NoChargeReason" ADD VALUE
      'treatment_session'`) — `server/prisma/migrations/`, `schema.prisma`
- [ ] T004 Migration `<ts>_treatment_sessions` per data-model.md: `treatment_plans.expected_session_count` smallint NULL CHECK 1–50,
      `session_count_reason` text NULL, `session_count_changed_at` timestamp NULL, `session_count_changed_by` uuid NULL;
      `appointments.treatment_plan_id` and `encounters.treatment_plan_id` uuid NULL FK `treatment_plans` ON DELETE SET NULL + index
      `(treatment_plan_id)` each; data step: `encounters.treatment_plan_id` = the single plan of the visit's live procedures (two plans → NULL);
      `prisma/rollback/<ts>_treatment_sessions.sql`; `npx prisma generate` in the worktree only
- [ ] T005 [P] `server/tests/migrations/treatment-sessions.test.ts`: backfill (one plan → set, two plans → NULL, no procedures → NULL), second run
      changes nothing, appointments untouched, rollback drops columns + index
- [ ] T006 Seam `server/src/shared/session-plan.ts` (`registerSessionPlanCheck`, `assertSessionPlan({ plan_id, patient_id, organization_id })`,
      `sessionPlanOf(plan_id)` → `{ id, plan_number, status, patient_id } | null`; organisation-level lookup, NO read-scope check (a doctor may hold a session of another doctor's plan — FR-002); nothing registered → refuse nothing, link ignored)
- [ ] T007 Fix every exhaustive map over the new enum values (compiler-guided): `invoice.constants.ts CONSULTATION_DESCRIPTION`, `shared/billing-math.ts
      consultationFee` (`treatment_session` → `0`), `invoice.service systemReasonOf` / `nothingToSendReason` / `SYSTEM_NO_CHARGE_REASONS`
      (`treatment_session`), `shared/visit-category.ts` types, `shared/visit-category.ts VISIT_CATEGORIES` (feeds 054's `ArrivalEntry`), client `VisitCategory` / `CATEGORY_TONE` / locale keys, `report.csv.ts` label

## Phase 3 — US1 Expected sessions (P1)
- [ ] T008 [P] [US1] `server/tests/treatment-plans/sessions.test.ts`: set / change / clear `expected_session_count` (1–50; 0 and 51 → 400), scope (own
      plans only for a doctor), reason required only when raising on Accepted / In-progress (400 `treatment_plan.session_reason_required`),
      lowering free, audit entry before / after / reason, prices and status untouched (SC-002)
- [ ] T009 [US1] `treatment-plan.repository.ts` (columns in selects, `updateSessionCount`), new `treatment-plan.sessions.ts` (`setExpectedSessions`,
      no Prisma), `PUT /treatment-plans/:id/sessions` route + validator + controller; audit registry entry; en + ar messages
- [ ] T010 [US1] Plan read: `expected_session_count`, reason fields (contracts.md)

## Phase 4 — US2 + US3 Book a session and arrive without a consultation fee (P1)
- [ ] T011 [P] [US2] `server/tests/appointments/session-booking.test.ts`: booking with `treatment_plan_id` (same patient, Accepted / In-progress; another
      patient's plan → 404; Presented / Completed plan → 400 `errors.plan_not_open_for_sessions`), `PUT` before arrival only, any doctor; walk-in (`POST /appointments/walk-in`) and doctor walk-in (`POST /encounters` without an appointment) with `treatment_plan_id`
- [ ] T012 [P] [US3] `server/tests/billing/session-visits.test.ts`: a booked session arrives → `visit_category = treatment_session`, no check-in invoice
      needed, status Checked-in (gate lets in, even outside any window), never anchors or uses a follow-up (054), a later check-up is decided by 054
      (SC-001); visit opened from it copies the plan; completing a session with nothing billable → system reason `treatment_session`
- [ ] T013 [US2] Appointment: `treatment_plan_id` in `APPOINTMENT_CREATE_FIELDS` / `_UPDATE_FIELDS`, validator, `createAppointment` / `update` call
      `assertSessionPlan` (appointment module imports only the seam), column in `appointment.repository` selects; walk-in body (`POST
      /appointments/walk-in`) and `createWalkInForEncounter` accept it
- [ ] T014 [US3] Treatment-plan module registers the seam check (`treatment-plan.hooks.ts` or `.sessions.ts`)
- [ ] T015 [US3] `encounter.arrival.ts`: appointment with a plan link and an open plan → decision `treatment_session` (stamp without snapshots); `shared/
      visit-category.ts arrivalCategoryFor` ignores `treatment_session` entries for the anchor and the allowance but keeps their `case_closed` (a doctor may close the case on a session visit — add a case to `tests/workspace/arrival-category.test.ts`); `createEncounter` copies the appointment's
      `treatment_plan_id`; doctor walk-in `POST /encounters` takes `treatment_plan_id`
- [ ] T016 [US3] Billing reads the category: `feeFor` / `checkInFee` / board fees for `treatment_session` = 0 (never *not set*), `draftOnCompletion`
      stamps the system reason, `nothingToSendReason` answers `treatment_session`; Today stats `treatment_sessions` (research R4)

## Phase 5 — US4 A visit becomes a session (P1)
- [ ] T017 [P] [US4] `server/tests/treatment-plans/session-link.test.ts`: recording a procedure linked to a planned procedure sets the encounter's plan when
      NULL (first plan wins); `PUT /encounters/:id/treatment-plan` link / unlink (unlink refused while procedures of that plan exist, 409
      `encounter.plan_has_procedures`; In-progress only; Encounters Update scope)
- [ ] T018 [US4] `reconcileProcedureLink` sets `encounters.treatment_plan_id` when NULL; route + service + validator for `PUT
      /encounters/:id/treatment-plan` in the encounter module (seam check); audited

## Phase 6 — US5/US6 Sessions list, reasons, cancel and no-show (P2)
- [ ] T019 [P] [US5/US6] `server/tests/treatment-plans/sessions-list.test.ts`: computed list (live encounters by date + start, then booked, then greyed
      cancelled / no-show), numbering without gaps after a cancel (SC-003), `of = max(expected, live)`, label without N when not estimated, moved
      appointment keeps its link, old plans / visits unchanged (SC-004)
- [ ] T020 [US5/US6] `treatment-plan.sessions.ts sessionsOf`, repository reads (`findSessionRows`), `plan_session` card field registered with
      `registerTodayCardField` (one lookup per board) + on the appointment and encounter reads

## Phase 7 — Client
- [ ] T021 [P] Tests: `client/src/test/components/treatment-plans/SessionsCard.test.tsx` (expected edit with reason, list, *Book session*), booking dialog
      plan picker + prefilled *Book session*, chips *Session 2/3*, visit header + *Session of TP-…* toggle, walk-in *This is a session of TP-…*, en + ar
- [ ] T022 `client/src/api/*` types (`plan_session`, `sessions`, `treatment_plan_id`, `treatment_session` category); `components/treatment-plans/SessionsCard.tsx`
      + `ExpectedSessionsDialog.tsx` on `pages/TreatmentPlan.tsx`
- [ ] T023 `BookAppointmentDialog` plan picker (patient's Accepted / In-progress plans; `initial.treatment_plan_id` from *Book session*); `WalkInCheckInDialog`
      toggle; `AppointmentDialog`, `TodayCard`, `WaitingTable` (`useTodayActions` chip `session`), visit header chip and *Treatment plan* section toggle in
      `pages/Encounter.tsx`
- [ ] T024 Locales en + ar (`treatmentSessions.*`, `visitCategory.category.treatment_session`, `reports.visit_categories.treatment_session`, chip keys), help
      topic `treatment_sessions` (`helpTopics.ts`, `public/locales/*/help.json`)

## Phase 8 — Polish
- [ ] T025 Demo CLIs still build believable data (`cli/demo-clinic` unchanged behaviour; a plan with sessions in the showcase if cheap)
- [ ] T026 Gate (plan.md): numbers into `quickstart.md`; fix only what this feature broke
- [ ] T027 Docs: `phases.md`, `specs/README.md` row, `docs/status-report.md` row, `CLAUDE.md` `# 056` block, `docs/todo-later.md` (planner decisions 1–4 to confirm)
- [ ] T028 Commit, push the branch, report (AGENTS §4), wait for the owner's "merge"; tick the queue entry
