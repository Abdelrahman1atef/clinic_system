# Implementation Plan: Reporting Dashboard

**Branch**: `025-reporting-dashboard` | **Date**: 2026-10-08 | **Spec**: [spec.md](./spec.md)

**Input**: `specs/025-reporting-dashboard/spec.md` (no clarification session — owner asked not to stop; decisions
D1–D17 recorded in the spec). MVP spec amended with the **v1.20** *Reporting Amendment* (`aefd686`) before this plan
(the document's version line is set to 1.20 at merge time, after 024's v1.19); constitution **1.1.0**.

## Summary

The owner's day at a glance on the home page (*Today at a glance*: every §15 figure plus 021's, one set of numbers,
reloaded with the waiting list), a finance dashboard for the accountant instead of placeholder zeros, and a *Reports*
page in the §1 Owner order — **Revenue** (billed vs collected per day/week/month with the collection ratio and the
change against the previous period; by doctor, by service/category, by payment method, all reconciling to the cent),
**Patients** (new vs returning, acquisition by referral source), **Appointments** (statuses, rescheduled apart,
no-show and cancellation rates over settled appointments, by doctor, reminder effectiveness, the no-show list with
*Rebook*), **Outstanding** (patients owing, aged in five buckets, credits apart, insurers' total). Scopes per §20:
the doctor sees their own practice, the accountant only money. Read-only aggregates in SQL by the organisation's
local day, cached in Redis (dashboard 5 min, invalidated on writes; reports 10 min), CSV downloads and bilingual PDF
prints, both audited. *My income* now counts plan invoices so it equals the doctor's report row. Decisions R1–R16
in [research.md](./research.md).

## Technical Context

- **Stack**: Express 5, Prisma 5 (`$queryRaw` tagged templates for aggregates), PostgreSQL 15, Redis 7 (`ioredis`,
  `shared/cache.ts`); React 19, React Router 7, Vite 8, Tailwind 4 tokens, `@react-pdf/renderer` (lazy, existing).
- **Dependencies**: none new (bar charts are a kit primitive; CSV writer shared; PDF pipeline existing).
- **Storage**: no table/enum/column. One migration `<ts>_reporting_indexes` (5 B-tree indexes, [data-model.md](./data-model.md)).
- **Jobs**: none (no scheduled reports; the 022 overdue job is unaffected — ageing uses due dates).
- **Seams** (verified in code, research header): `appointment.today.ts` `todayStats` (reused for FR-002);
  `billing.repository.ts` `findBilled` / `findCollected` (attribution, R3) and `migrationFinishedAt` (R13);
  `shared/cache.ts` `remember` / `invalidatePrefix` (+ `invalidateDashboard`, R7) called from
  `appointment.service.ts` `invalidate`, `patient.service.ts` `invalidatePatient`, `payment.service.ts`
  `createPayment` / `refundPayment`, `invoice.service.ts` `issueInvoice` / `cancelInvoice`, `invoice.credit.ts`
  `createCreditNote`, `insurer-payment.service.ts` `createInsurerPayment`; `clinical-exchange/csv.ts` → `shared/csv.ts`
  (R8); `POST /report-events` (`clinical-exchange` validator/service/constants) + `business_report` (R9);
  `config/permissions.ts` `SCOPE_RANK` (`financial` 2, R5); client `ClinicDashboard` (`TodayStats` slot,
  `reloadKey`), `Dashboard.tsx`, `PlaceholderDashboard.tsx` (deleted), `navigation.ts`, `App.tsx`,
  `usePermissions.ts`, `reports/ReportDocument.tsx` (+ `ReportTable`), `components/billing/reportHeaders.ts`
  (`printPdf`, `loadOrganizationHeader`), `SendMessageDialog`, `pages/Appointments.tsx` `BookingRequest.rebookedFrom`,
  `hubPath(id, 'billing')`, `pages/CashSummary.tsx` (`?date=`).
- **API surface**: 8 new `GET /reports/*` routes ([contracts/endpoints.md](./contracts/endpoints.md)), one extended
  (`POST /report-events` kind `business_report`), one changed in behaviour (`GET /billing/provider-income`
  attribution). No new permission pair; no grant change.
- **Testing**: Jest + Supertest against `clinic_system_test` with Redis db 1 (`server/tests/reports/*`), fixed
  clocks for "today" / "now" (as the communication tick tests), fixture parity
  `tests/fixtures/report-periods-reference.json` in both workspaces; Vitest + RTL (`client/src/test/...`).
- **Targets**: SC-001 (0 clicks, ≤ 2 s at 150 appointments/day), SC-002 (3 clicks), SC-003 (reconciliation to the
  cent, 6 identities), SC-004 (§20 replay + scope refusals), SC-005 (≤ 1 min on the dashboard; ≤ 10 min / at once on
  *Refresh* for reports), SC-006 (year report ≤ 5 s computed, ≤ 1 s cached), SC-007 (CSV/PDF in both languages, 100 %
  audited), SC-008 (§21 Reporting #1–#18 tested).
- **Scale/Scope**: small to mid-size clinics (≤ 25 000 appointments and 20 000 invoices a year per organisation);
  one or a few branches; one currency and one time zone per organisation.

## Constitution Check

*Pre-research and re-checked after Phase 1 design — no change.*

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec §§ cited; matches MVP | ✅ | §15 + v1.20 *Reporting Amendment* (definitions, rules 1–16, endpoints), §1 Owner workflow, §8 rule 19 / §15 note, §12 rule 25 note, §19 indexes, §20 Reports note, §21 Reporting #1–#18. Endpoint paths are §15's eight (+ the 022/021 routes they extend). |
| II | `phases.md` items | ✅ | Phase 5: Daily dashboard, Revenue reports, Appointment reports, Patient reports; Phase 6 *Redis caching implementation* note (dashboard caches). Ticked at merge time (see *Merge-time doc edits*). |
| III | i18n | ✅ | `reports.*`, `dashboard.glance.*`, `dashboard.finance.*`, `dashboard.welcome.*`, `nav.reports` (client) and `reports.*` errors + `reports.csv.*` columns (server), en + ar in the same commits; CSV headers by `req.t`; Arabic plural forms; RTL charts by document direction. |
| IV | Kit only | ✅ | New primitive `BarChart` added to `components/ui` first (+ `index.ts`, gallery); pages use `Card`, `StatCard`, `Tabs`, `SegmentedControl`, `FilterBar`, `Table`, `Pagination`, `Select`, `Input`, `Button`, `Alert`, `Badge`. Chart colours are tokens (`--color-chart-1..3`). |
| V | Envelope | ✅ | JSON via `successResponse`; CSV via `fileResponse`; `POST /report-events` stays `noContentResponse`. |
| VI | Layering, validators, migration, enums | ✅ | New module `report` with the five layer files (+ constants and per-report assembly files without Prisma); every query in `report.repository.ts` (`$queryRaw` tagged templates only); query validators on every route (GETs — the constitution's "every write" plus field errors for reads, as billing); shared pure rules in `shared/report-periods.ts`, `shared/csv.ts`, `shared/attribution.ts` (type-only Prisma import); one recorded migration; no new enum. |
| VII | JWT, RBAC, audit | ✅ (one justified choice) | JWT + `requirePermission('reports','read')` on all eight routes; (b)/(c) narrowed and refused in the service (R5); §20 replay + auth `CONTRACT` entries. Writes: none. CSV exports and prints recorded (`export` / `print`); report JSON reads not recorded — Complexity Tracking. No secrets. |
| VIII | UUIDs, timestamps, scoping, §19 indexes | ✅ | No new table; every query scoped by `organization_id` (and branch when given); the five §19 v1.20 indexes in the migration; money read from snapshots (invoice and line totals), never re-priced. |
| IX | Tests | ✅ | No state machine added (reports are read-only); fixture-parity rules; each metric definition with worked numbers (spec scenarios); every §21 Reporting case; §20 replay including the scope refusals; cache hit / invalidation / `fresh`; CSV formula guard; client tests per story. |
| — | Dependencies | ✅ | None. |
| — | Minimize steps (`docs/rules.md` §6a) | ✅ | Click counts in [contracts/ui.md](./contracts/ui.md) and [quickstart.md](./quickstart.md): figures with 0 clicks, Owner workflow 3, every drill-down 1, CSV 1, print 1, payment reminder 2, rebook 3; every new component mounted (dashboard, Reports page, nav). |

## Project Structure

### Documentation (this feature)

```text
specs/025-reporting-dashboard/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md, tasks.md
├── contracts/{endpoints,ui}.md
└── checklists/requirements.md
```

### Source Code (repository root)

```text
server/
  prisma/schema.prisma (+5 @@index); prisma/migrations/<ts>_reporting_indexes/migration.sql
  src/shared/report-periods.ts                       # NEW pure: grouping, buckets, comparison, rate, age bucket, settled
  src/shared/csv.ts                                  # NEW (moved from modules/clinical-exchange/csv.ts) + columns + formula guard
  src/shared/attribution.ts                          # NEW Prisma where-builder (type-only import)
  src/shared/cache.ts                                # remember({ fresh }), dashboardPrefix, invalidateDashboard
  src/modules/report/report.{routes,controller,service,repository,validator,constants}.ts            # NEW
  src/modules/report/report.{dashboard,revenue,appointments,patients,outstanding,csv}.ts            # NEW (no Prisma)
  src/modules/billing/billing.repository.ts          # findBilled / findCollected take attributedTo()
  src/modules/clinical-exchange/{clinical-exchange.constants,validator,service}.ts, csv.ts (deleted)   # business_report kind
  src/modules/{appointment/appointment.service,patient/patient.service,payment/payment.service,
               invoice/invoice.service,invoice/invoice.credit,insurer-payment/insurer-payment.service}.ts   # invalidateDashboard
  src/config/permissions.ts                          # SCOPE_RANK financial 2
  src/app.ts                                         # app.use('/api/v1/reports', reportRoutes)
  src/config/locales/{en,ar}/translation.json        # reports.* errors, reports.csv.*, reports.sources.*
  scripts/seed-report-demo.ts; package.json "seed:report-demo"     # development data + --volume year
  tests/reports/*.test.ts; tests/fixtures/report-periods-reference.json
  tests/rbac/matrix.test.ts; tests/architecture/auth-matrix.test.ts; tests/billing/provider-income.test.ts;
  tests/exchange/report-events.test.ts (business_report); tests/exchange/* (csv move)
client/
  src/components/ui/BarChart.tsx (+ index.ts); src/styles/tokens.css (--color-chart-1..3); src/pages/dev/Gallery.tsx
  src/components/dashboard/{TodayAtAGlance,FinanceDashboard,WelcomeDashboard}.tsx; PlaceholderDashboard.tsx (deleted)
  src/components/dashboard/ClinicDashboard.tsx; src/pages/Dashboard.tsx
  src/components/reports/{ReportFilters,ReportTotals,RevenueTab,PatientsTab,AppointmentsTab,OutstandingTab,
                          CsvButton,PrintReportButton,GeneratedAt}.tsx, {periods,format,reportTabs,useReport}.ts
  src/pages/Reports.tsx; src/App.tsx; src/layout/navigation.ts; src/hooks/usePermissions.ts
  src/reports/{BusinessReport.tsx, ReportDocument.tsx (+ReportTable)}; src/pages/CashSummary.tsx (?date=)
  src/api/{reports,report-events}.ts; public/locales/{en,ar}/translation.json
  src/test/{ui/BarChart,components/reports/*,components/dashboard/*,pages/Reports*,pages/Dashboard*,reports/BusinessReport}.test.tsx,
  src/test/fixtures/report-periods-reference.json
```

**Structure Decision**: the existing web-application layout (`server/` + `client/`); one new server module `report`
(read-only) and one client folder `components/reports/`, following 022's `billing` + `components/billing/` split.

## Implementation order

1. **Foundation**: migration + `@@index`; `shared/report-periods.ts` + fixture + client mirror; `shared/csv.ts` move
   (+ guard, clinical-exchange re-pointed); `shared/attribution.ts`; `shared/cache.ts` additions; `SCOPE_RANK`;
   `report` module skeleton (routes mounted, validators, scope resolution, cache wrapper, CSV/audit plumbing);
   `BarChart` primitive + tokens; `api/reports.ts`, `usePermissions.scopeOf`, `useReport`, `GeneratedAt`,
   `ReportFilters`, `ReportTotals`, `CsvButton`, `reportTabs`, Reports page shell + nav + route; locale scaffolding.
2. **US1** dashboard (server dashboard answer + invalidation call sites; `TodayAtAGlance` in `ClinicDashboard`).
3. **US2** revenue (periods, by doctor + attribution change in billing, by service, by method; `RevenueTab`).
4. **US3** outstanding (`OutstandingTab`, send reminder).
5. **US4** appointments + no-shows (reminders; `AppointmentsTab`, rebook).
6. **US5** patients (`PatientsTab`).
7. **US6** role shaping (scope refusals end to end, finance and welcome dashboards, doctor views, §20 replay).
8. **US7** export & print (CSV parts and audit per report, `BusinessReport` PDF, `business_report` event).
9. **Polish**: demo/volume seed + SC-006 timing, full suites, lint, build, browser walk EN/AR (Brave, Chrome
   extension), docs, merge `--no-ff` into `master`, push.

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| Report JSON reads are not written to the audit log (§17 "sensitive reads … financial data") | The dashboard reloads every 30 s per open screen; reports are aggregates; the audit log would fill with reads nobody reviews. Data leaving the system (CSV, print) **is** recorded. Precedent: the invoice list and *Visits to invoice* are not recorded (§17 v1.17 note). | Recording every read buries real actions; recording only the outstanding list's reads was considered but the CSV/print entries already cover its export |
| `prisma.$queryRaw` aggregates in `report.repository.ts` | Grouping timestamps by the organisation's local day and summing a year of rows needs SQL (`AT TIME ZONE`, `GROUP BY`); Prisma `groupBy` cannot group by a computed date. Tagged templates bind every value (no injection) | Loading every row into Node (as `providerIncome`) misses SC-006 for a year at 20 000 invoices; stored summary tables violate D16 and need rebuilds on every correction |
| Attribution written twice (SQL `COALESCE` and `shared/attribution.ts` for Prisma) | The reports aggregate in SQL; *My income* (022) keeps its Prisma queries | Rewriting provider income in SQL is a larger change to a shipped feature; one parity test (`attribution-parity.test.ts`) pins the two together |
| 022 behaviour change: provider income counts plan invoices | D3 / SC-003: a doctor's report row must equal *My income*; plan invoices are the largest dental amounts | Keeping encounter-only attribution leaves plan work in *Not linked to a provider* and makes the two pages disagree |
| `SCOPE_RANK.financial` raised above `summary` | FR-028: a user with both (b) and (c) must resolve deterministically; `reports:read` is the only pair with both qualifiers | Unioning two scopes per request through every query for a combination no system role has |
| MVP *Document Version* line (line 3) not bumped to 1.20 before this plan (constitution I) | Feature 024 (v1.19) is specified in parallel on another branch; both edit line 3, so the lead sets it at merge. The amendment itself (*Reporting Amendment (v1.20)*, its §12/§19/§20/§21 notes) **was** committed before the plan (`aefd686` before `18faf96`) and is headed v1.20 | Editing line 3 here guarantees a merge conflict with 024 and a wrong order (1.20 before 1.19) |
| Report results cached without write invalidation (TTL 10 min + *Refresh*) | MVP §15 strategy; past periods rarely change; org-wide SCANs on every payment would be costly | Invalidating every report key on each write; the dashboard (today's figures) **is** invalidated on writes |

## Merge-time doc edits (not edited during this documentation cycle; applied by T043 in the final docs commit just before the merge — or by the lead when the lead merges)

- `docs/mvp-specification-v1.md` line 3: Document Version **1.20**, with the v1.20 entry: "*1.20 — 2026-10-08,
  feature 025 (reporting dashboard): §15 Reporting Amendment — metric definitions in the organisation time zone
  (reschedule moves, settled appointments, billed / credit notes / net billed / collected / collection ratio,
  provider attribution incl. plan invoices, patient outstanding and age buckets, insurers owe, new vs returning,
  registrations and conversion, reminded appointments), rules 1–16 (dashboard and *Today at a glance*, finance
  dashboard, scopes (b) own practice and (c) money only, periods and comparison, revenue / by doctor / by service /
  by method, appointments, no-shows, patients, outstanding, branch, validation, caching and invalidation, CSV
  exports and prints, provider income attribution) and endpoints; §12 rule 25 note; §19 indexes; §20 Reports note;
  §21 Reporting #1–#18*".
- `phases.md` Phase 5: tick **Daily dashboard**, **Revenue reports**, **Appointment reports**, **Patient reports**
  with a short note each (025: *Today at a glance* + finance dashboard; billed vs collected, by doctor / service /
  method, collection ratio, comparison; statuses, rates over settled appointments, reminders, no-show list with
  rebook; new vs returning, acquisition) and a Phase 5 banner line for feature 025; Phase 6 *Redis caching
  implementation* note: "dashboard cache (5 min, invalidated on writes) and report caches (10 min) arrived with
  025".
- `specs/README.md`: row 025 → ✅ *implemented <date> (branch `025-reporting-dashboard`, merged into `master`; MVP
  v1.20)*.
- `CLAUDE.md` project structure: `modules/report/` (read-only `/reports/*`, per-report assembly files,
  `report.csv.ts`; imports `appointment.today` and `billing.repository` one way), `shared/report-periods.ts`,
  `shared/csv.ts` (moved from clinical-exchange), `shared/attribution.ts`, `shared/cache.ts`
  `invalidateDashboard`; client `components/ui/BarChart.tsx`, `components/reports/*`, `components/dashboard/
  {TodayAtAGlance,FinanceDashboard,WelcomeDashboard}`, `pages/Reports.tsx`, `reports/BusinessReport.tsx` +
  `ReportTable`; migration list + `reporting_indexes`; tests `tests/reports/`.
- `docs/status-report.md`: the 025 session hand-off (what is built, verified, what the owner walks — quickstart 1–15).
- `.specify/memory/constitution.md` — no change (no drift retired or added).
