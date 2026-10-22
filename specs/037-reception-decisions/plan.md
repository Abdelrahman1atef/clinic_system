# Implementation Plan: Reception Decisions — Front Desk From the Tester's Notes

**Branch**: `037-reception-decisions` | **Date**: 2026-10-22 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/037-reception-decisions/spec.md`

## Summary

The owner's six answers to the tester's reception notes, on top of `bugfix/reception-notes`. **D4**: an invoice may
belong to an appointment (`invoices.appointment_id`) — the **check-in invoice** with the consultation, prepared by
`POST /appointments/:id/invoice`, issued and paid through the existing endpoints from the existing payment dialog;
completion leaves the consultation out when it exists and counts it as the visit's live invoice; attribution gains
the appointment's provider (Prisma `attributedTo` and the SQL twin). The front desk reaches it with *Check in and
pay* on the Today card, *Take the consultation fee now* in the walk-in dialog, a *Walk-in* button on the dashboard's
waiting room and *Register and check in*; cards show the check-in invoice's chip. **D2**: a new permission
`invoices:discount` (+ data step) guards discount changes on drafts; `organizations.max_discount_pct` caps them for
everyone but billing-settings holders. **D3**: `patients.national_id_type`, the forms carry Arabic names and the ID,
an insurance coverage needs the ID (and may carry it). **D6**: the doctor's summary scope follows attribution in the
invoice list, detail, outstanding and the plan's invoices. **D1**: earlier visits fold to two rows. **D5**: stories.

## Technical Context

**Language/Version**: TypeScript 5 — Node 24 / Express 4 / Prisma 6 (`server/`), React 19 / Vite (`client/`)

**Primary Dependencies**: existing only (express-validator, Prisma, React Router, i18next, the kit in
`client/src/components/ui`)

**Storage**: PostgreSQL 15 — one migration `20261023100000_front_desk` (column, enum, column, partial unique index,
permission data step); row-level security unchanged (no new table)

**Testing**: Jest + Supertest (`server/tests`, own database `clinic_system_037_test`, `REDIS_DB=8`, one file at a time
for the big folders); Vitest + RTL (`client/src/test`, 4 shards)

**Target Platform**: the clinic web app (Arabic and English, light and dark)

**Project Type**: web application (server + client)

**Performance Goals**: the Today board keeps its budget (one extra query per board for check-in invoices, one for fees,
both batched); no new per-card request

**Constraints**: constitution IV (kit only, tokens), V (envelope), VI (Prisma only in repositories, migrations not
`db push`), VII (RBAC per §20 — new matrix row; audit every write), VIII (organisation scoping, RLS), bilingual parity;
the encounter module never imports billing (billing reads the visit category through
`encounter.visit-category.ts`, which already owns the board's categories)

**Scale/Scope**: 1 migration, 1 new route, ~12 server files changed, ~16 client files changed, 4 new server test files +
~8 updated, ~9 client test files new or updated

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status |
|---|---|
| I. Spec is the source of truth — MVP v1.33 amended first (`71e5412`, clarified `576d086`); every FR cites it | ✅ |
| II. Roadmap — `phases.md` item *Front desk from the tester's notes (037)*; ticked at the end | ✅ |
| III. Bilingual — every new string in `public/locales/{en,ar}/translation.json` (parity test); names never translated (D3) | ✅ |
| IV. Design system — kit controls only (`Button`, `Checkbox`, `Select`, `Input`, `Badge`, `Modal`, `PatientPicker`); tokens only | ✅ |
| V. API envelope — the new route answers through `utils/response.ts` | ✅ |
| VI. Layering — Prisma only in `invoice.repository.ts`, `patient.repository.ts`, `billing-settings.repository.ts`, `billing.repository.ts`, `report.repository.ts`; one recorded migration | ✅ |
| VII. Security — `POST /appointments/:id/invoice` behind Invoices Create; `invoices:discount` checked in the service for every discount change; the §20 matrix test lists the new row and route; writes audited (self-audited sub-path + the audit middleware) | ✅ |
| VIII. Tenancy — every lookup by `organization_id`; the new column lives on an RLS table | ✅ |
| IX. Tests — every FR mapped to a server or client test, written first (owner rule: separate Tests phase) | ✅ |

Post-design re-check: unchanged — no new table, no new dependency, one route, the encounter → billing direction kept. ✅

## Project Structure

### Documentation (this feature)

```text
specs/037-reception-decisions/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md
├── contracts/{api.md, ui.md}
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
server/prisma/schema.prisma                         Invoice.appointment_id (+ Appointment.invoices), Patient.national_id_type (enum NationalIdType), Organization.max_discount_pct
server/prisma/migrations/20261023100000_front_desk/ column + FK + partial unique index, enum + column, column, invoices:discount data step
server/src/config/permissions.ts                    row('invoices', 'discount', true, true, false, false, false, true)
server/src/config/modules.ts                        invoices:discount → the billing module (as invoices:*)
server/src/shared/attribution.ts                    + appointment's provider; notLinked + appointment_id null
server/src/modules/report/report.repository.ts      ATTRIBUTED / ATTRIBUTION_JOINS + appointments
server/src/modules/invoice/invoice.repository.ts    appointment includes, findLiveByAppointment(s), findAppointment, list/outstanding filters by attribution
server/src/modules/invoice/invoice.service.ts       invoiceForAppointment, encounterLines without the consultation after a check-in invoice, billing state with it,
                                                    discount grant + cap (updateInvoice, addItem, updateItem), detail scope by attribution, planInvoices for doctors
server/src/modules/invoice/invoice.appointment.routes.ts  POST /appointments/:appointmentId/invoice (mounted in app.ts before the appointments router)
server/src/modules/invoice/invoice.hooks.ts         card fields checkin_invoice, consultation_fee; invoice / billing_state fall back to the check-in invoice
server/src/modules/encounter/encounter.visit-category.ts  export boardCategories; visit-category answer + consultation_fee
server/src/modules/billing/billing.repository.ts    visits-to-invoice: a live check-in invoice counts as the visit's
server/src/modules/billing-settings/*               max_discount_pct
server/src/modules/patient/*                        national_id_type; coverage: insurance needs the ID, the request may carry it
server/src/modules/audit/audit.registry.ts          POST /appointments/:id/invoice self-audited
client/src/api/{appointments,invoices,billing-settings,patients,coverage}.ts
client/src/components/appointments/{TodayCard,WalkInCheckInDialog}.tsx, dashboard/WaitingList.tsx
client/src/components/billing/{PaymentDialog,InvoiceLineDialog}.tsx, pages/{Invoice,AdminBillingSettings,AddPatient,PatientHub}.tsx
client/src/components/patients/{PatientForm,form-values,CoverageDialog}.tsx, encounters/PatientVisitHistory.tsx
client/public/locales/{en,ar}/translation.json
docs/{user-stories-and-workflows(.ar).md, status-report.md, todo-later.md}, docs/feedback/2026-10-22-reception-notes.md, phases.md, specs/README.md, CLAUDE.md
```

**Structure Decision**: billing owns the check-in invoice (route mounted before the appointments router, as intake
and visit-category are); the appointment module stays unaware of invoices; the client composes the existing check-in,
the new endpoint and the existing payment dialog.

## Phases

See [tasks.md](tasks.md). Owner rule (2026-10-22): **Tests** (written first, failing) and **Build** are separate
phases — setup (migration, types) → tests (US1–US6, must fail) → build (server, then client) → polish (stories, docs,
gate, review, merge).

## Complexity Tracking

None — no new table or dependency; the second invoice per visit uses a separate key (`appointment_id`) so the
existing one-live-invoice-per-visit index stays untouched.
