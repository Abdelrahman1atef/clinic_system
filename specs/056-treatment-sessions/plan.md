# Plan — 056 Treatment sessions

**Spec**: [spec.md](./spec.md) · **Research**: [research.md](./research.md) · **Data model**: [data-model.md](./data-model.md) ·
**Contracts**: [contracts.md](./contracts.md) · **Quickstart**: [quickstart.md](./quickstart.md) · MVP next free version at merge ·
Lane 3 (owner "all three specs approved" 2026-10-30; merge on "merge"). **Stacked on 054** (`visit_category` fixed at the arrival,
the arrival rule, treatment sessions never use a follow-up).

## Where the code lives today (read first)

| Concern | File |
|---|---|
| Plan entity, service, repository | `server/src/modules/treatment-plan/*` (`validatePlannedLink` / `reconcileProcedureLink` = the procedure ↔ planned-item hooks) |
| Procedure's derived plan | `procedures.treatment_plan_id` (never client-supplied — clinical-hooks v2) |
| Booking | `appointment.service.createAppointment`, `APPOINTMENT_CREATE_FIELDS` / `_UPDATE_FIELDS` (`appointment.constants.ts`), validator |
| Arrival category (054) | `shared/visit-category.ts arrivalCategoryFor`, `shared/arrival-category.ts`, `encounter/encounter.arrival.ts` + `.arrival.repository.ts`, `appointment.service transition` / `createWalkInForEncounter`, `encounter.service createEncounter` |
| Fee of a category | `shared/billing-math.ts consultationFee`, `invoice.service feeFor`, `checkInFee`, `systemReasonOf`, `nothingToSendReason`, `CONSULTATION_DESCRIPTION`, board `boardFees` |
| Today / appointment cards | `appointment.today.ts` registered card fields, `encounter.visit-category.ts` card fields, client `useTodayActions`, `TodayCard`, `WaitingTable`, `AppointmentDialog`, `BookAppointmentDialog` |
| Plan page | `client/src/pages/TreatmentPlan.tsx`, `components/treatment-plans/*` |

## Design

1. **Enums** (own migration — PostgreSQL cannot use an added enum value in the transaction that adds it): `VisitCategory` +=
   `treatment_session`, `NoChargeReason` += `treatment_session` (a session visit with nothing billable is *covered* by its plan, not a
   billing gap — research R3). Every exhaustive map over the category gets the new member (compiler-guided): `CONSULTATION_DESCRIPTION`,
   `consultationFee` (→ `0`: no consultation line, the check-in gate lets in, never *not set*), `systemReasonOf` / `nothingToSendReason`,
   client tone / label maps, reports (research R4).
2. **Columns**: `treatment_plans.expected_session_count` (+ `session_count_reason`, `_changed_at`, `_changed_by`),
   `appointments.treatment_plan_id`, `encounters.treatment_plan_id` (FKs `SET NULL`, indexes). Data step backfills
   `encounters.treatment_plan_id` from procedures belonging to exactly one plan. Rollback file + replay test.
3. **Plan service** (`treatment-plan.sessions.ts`, no Prisma; repository functions): `setExpectedSessions(planId, count, reason, actor)`
   (plan write scope; reason 3–300 required when raising on Accepted / In-progress; audit before / after / reason), `sessionsOf(plan)`
   (computed: live encounters by date + start, then arrived-not appointments, then greyed cancelled / no-show; numbers 1…n;
   `of = max(expected, live)`). `GET /treatment-plans/:id` adds the fields and `sessions`; the list stays unchanged.
4. **Link rules** through a seam `shared/session-plan.ts` (`registerSessionPlanCheck` / `assertSessionPlan(plan_id, patient_id)`): the
   appointment and encounter modules must not import treatment-plan. Same patient; plan Accepted / In-progress; any doctor. Booking and
   `PUT /appointments/:id` (not arrived) accept `treatment_plan_id`; `createEncounter` copies it from the appointment;
   `reconcileProcedureLink` sets `encounters.treatment_plan_id` when NULL; `PUT /encounters/:id/treatment-plan` links / unlinks
   (unlink refused while the visit has procedures of that plan).
5. **Category at the arrival** (054's `encounter.arrival.ts`): when the appointment has a plan link (read in the same transaction) and the
   plan is Accepted / In-progress → `treatment_session` (stamp without snapshots). In the pure rule `treatment_session` entries are
   skipped: they never anchor, never use the allowance, never end a window (054 FR-004). A walk-in visit created with a plan link gets it
   at creation (the walk-in appointment is stamped in the same transaction).
6. **Cards**: `plan_session { plan_id, plan_number, number, of }` registered by the treatment-plan module as a Today card field (one
   lookup per board), on the appointment read and on the encounter read.
7. **Client**: plan *Sessions* card (expected number, edit dialog with reason, list, *Book session*), booking dialog plan picker, chips
   *Session 2/3* (card, table, appointment dialog, visit header), visit *Session of TP-…* toggle, walk-in *This is a session of TP-…*,
   help topic `treatment_sessions`; en + ar.
8. **Spec amendment first**: §8 `Appointment.treatment_plan_id`, §9 `Encounter.treatment_plan_id` + rule 23 note, §11
   `TreatmentPlan.expected_session_count` + rules, §12 rule 14 / 27, §19, §20 note, §21.

## Constitution check

Layering (Prisma only in repositories) ✔ · i18n en + ar ✔ · tokens only ✔ · RLS: columns on existing forced-RLS tables, no new table ✔ ·
audit: plan change audited with the reason; booking and visit link audited by their own writes ✔ · migration additive + data step with
rollback (H5) ✔ · §20: no new pair ✔ · appointment → treatment-plan one-way through a seam ✔ · amendment first ✔.

## Risks

- Every exhaustive map over `VisitCategory` / `NoChargeReason` (server, client, reports, demo CLI) — `tsc` finds them.
- 054's arrival transaction reads one more row (the appointment's plan) inside the same lock.
- A session visit with nothing billable must not show as a billing gap (`draftOnCompletion`, *visits to invoice*): R3.
- Reports grouping by category (`report.dashboard.ts`): R4.

## Gate (AGENTS §3, Lane 3)

Server tsc + lint; Jest one file per process for `treatment-plans`, `appointments`, `encounters`, `billing`, `workspace`, `cycle`,
`reports`, `migrations`, `architecture`, `cli`, `rbac`; migration safety. Client tsc, lint, 4 shards, build:check. Numbers in
`quickstart.md` and the status-report row.
