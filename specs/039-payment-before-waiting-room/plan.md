# Implementation Plan: Payment Before the Waiting Room

**Branch**: `039-payment-before-waiting-room` | **Date**: 2026-10-23 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/039-payment-before-waiting-room/spec.md`

## Summary

A new appointment status **`awaiting_payment`** between Confirmed and Checked-in. `POST /appointments/:id/check-in` asks
billing — through a registered seam (`shared/checkin-payment.ts`, registered by `invoice.hooks.ts`) — whether the
consultation is due: the clinic's `checkin_payment_required` is on, the fee of the visit category (037's check-in invoice
fee) is above 0, the appointment is today's and its live check-in invoice does not satisfy `checkin_payment_rule`
(`checkInPaymentSatisfied` in `shared/billing-math.ts`, mirrored in the client). After a payment
(`payment.service.ts createPayment`) or an issue (`invoice.service.ts issueInvoice`) billing admits the patient through
`appointmentService.admitAfterPayment` (billing already imports the appointment module through the encounter module; the
reverse never happens). `POST /appointments/:id/admit-unpaid` lets the desk admit with a reason. The client gets the group
*At the desk — awaiting payment* on the Today board, *Take payment* / *Let in without payment* on the card and in the
appointment dialog, the setting on *Billing settings*, and the status in every status list.

## Technical Context

**Language/Version**: TypeScript 5 — Node 24 / Express 4 / Prisma 5 (`server/`), React 19 / Vite (`client/`)

**Primary Dependencies**: existing only

**Storage**: PostgreSQL 15 — two migrations: `20261023130000_appointment_status_awaiting_payment` (`ALTER TYPE … ADD VALUE
… BEFORE 'checked_in'` on its own — a new enum value cannot be used in the transaction that adds it) and
`20261023150000_checkin_payment` (enum `CheckinPaymentRule`, two `organizations` columns, `appointments.unpaid_admission_reason`);
additive, no new table, row-level security unchanged

**Testing**: Jest + Supertest (`server/tests`, own database `clinic_system_039_test`, `REDIS_DB=10`, one file at a time);
Vitest + RTL (`client/src/test`)

**Target Platform**: the clinic web app (Arabic and English, light and dark)

**Project Type**: web application (server + client)

**Performance Goals**: a check-in adds one billing lookup (organisation, appointment, visit category, live invoice); the
board and the stats gain no query

**Constraints**: constitution IV (kit only, tokens), V (envelope), VI (Prisma only in repositories, recorded migrations),
VII (RBAC per §20 — admit-unpaid behind the existing Appointments Update; audit every write), VIII (organisation scoping);
the appointment module imports nothing from billing (seam); concurrency by conditional writes (`updateFromStatus`)

**Scale/Scope**: 2 migrations, 1 new route, ~20 server files, ~25 client files, 2 new server test files + ~8 extended,
~8 client test files new or extended

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status |
|---|---|
| I. Spec is the source of truth — MVP v1.35 amended first; every FR cites it | ✅ |
| II. Roadmap — `phases.md` Phase 6 item *Payment before the waiting room (039)*; ticked at the end | ✅ |
| III. Bilingual — every new string in `client/public/locales/{en,ar}` and `server/src/config/locales/{en,ar}` (parity tests) | ✅ |
| IV. Design system — kit controls only (`Toggle`, `Select`, `Textarea`, `Checkbox`, `Modal`, `Badge`, `Button`); tokens only | ✅ |
| V. API envelope — the new route answers through `utils/response.ts` | ✅ |
| VI. Layering — Prisma only in `appointment.repository.ts`, `invoice.repository.ts`, `billing-settings.repository.ts`, `encounter.repository.ts`; two recorded, additive migrations | ✅ |
| VII. Security — `POST /appointments/:id/admit-unpaid` behind Appointments Update (no new permission); the §20 matrix tests list the route; writes audited (audit middleware diff for admit-unpaid, a service entry for the admission after payment, the billing-settings diff) | ✅ |
| VIII. Tenancy — every lookup by `organization_id`; the new columns live on RLS tables (`appointments`) or the organisation | ✅ |
| IX. Tests — every FR mapped to a server or client test, written first (separate Tests phase) | ✅ |

Post-design re-check: unchanged — no new table, permission or dependency; the appointment → billing direction stays a seam. ✅

## Project Structure

### Documentation (this feature)

```text
specs/039-payment-before-waiting-room/
├── spec.md, plan.md, quickstart.md
└── tasks.md
```

### Source Code (repository root)

```text
server/prisma/schema.prisma                                  AppointmentStatus.awaiting_payment, enum CheckinPaymentRule, Organization.checkin_payment_required/_rule, Appointment.unpaid_admission_reason
server/prisma/migrations/20261023130000_appointment_status_awaiting_payment/   ALTER TYPE ADD VALUE (own migration)
server/prisma/migrations/20261023150000_checkin_payment/     enum + columns
server/src/shared/checkin-payment.ts                         NEW seam: registerCheckInPaymentGate / checkInPaymentDue
server/src/shared/billing-math.ts                            checkInPaymentSatisfied (+ client mirror, fixture cases)
server/src/modules/appointment/{constants,service,controller,routes,validator,repository,today}.ts   transitions, check-in gate, admitUnpaid, admitAfterPayment, stats
server/src/modules/invoice/{invoice.service,invoice.repository,invoice.hooks}.ts   checkInFee, checkInPaymentDue, admitIfPaid (issue), CHECK_IN_BILLABLE
server/src/modules/payment/payment.service.ts                createPayment → admitIfPaid
server/src/modules/billing-settings/*                        the two settings
server/src/modules/encounter/{encounter.visit-category,encounter.repository}.ts   visit-category answer + checkin_payment_required; booked pairs
server/src/modules/{intake,patient,report}/*                 status lists
server/src/config/locales/{en,ar}/translation.json           messages + reports.statuses + error keys
client/src/api/{appointments,billing-settings,reports}.ts
client/src/components/appointments/{todayGroups.ts,TodayCard,AdmitUnpaidDialog (NEW),WalkInCheckInDialog,AppointmentDialog,CalendarGrid}.tsx, checkIn.ts (NEW)
client/src/components/dashboard/{TodayStats,TodayAtAGlance}.tsx, components/patients/hub/{AppointmentsTab,OverviewTab}.tsx
client/src/components/{intake/intake.ts,billing/math.ts,reports/AppointmentsTab.tsx}, reports/businessReportData.ts
client/src/pages/{AdminBillingSettings,Appointments}.tsx
client/public/locales/{en,ar}/translation.json
docs/{mvp-specification-v1.md, user-stories-and-workflows(.ar).md, status-report.md, todo-later.md}, phases.md, specs/README.md, CLAUDE.md
```

**Structure Decision**: billing owns the payment question and the admission after payment; the appointment module owns the
status, the transitions and the let-in. The seam is registered on import of `invoice.hooks.ts` (the server loads it with the
invoice routes); a CLI that never loads billing checks patients in as before.

## Phases

See [tasks.md](tasks.md): Setup (migrations, schema, generate) → **Tests** (written first, run red) → **Build** (server, then
client) → Polish (docs) → gate.

## Complexity Tracking

None — no new table, permission or dependency.
