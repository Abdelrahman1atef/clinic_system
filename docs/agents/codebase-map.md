# Codebase map — where things live and how they plug together

For agents (Codex, Claude) changing this repository. `AGENTS.md` holds the rules; this file says where to look. The
full per-feature notes are the `# NNN` blocks of `CLAUDE.md` and each feature's `specs/NNN-*/plan.md`.

## Workspaces

| Folder | What | Port (dev) |
|---|---|---|
| `server/` | Express 5 + Prisma 5 + PostgreSQL 15 (row-level security) + Redis 7 / BullMQ, Jest | API 5000 |
| `client/` | Clinic app — React 19 + Vite + Tailwind 4, Vitest | 5173 |
| `admin/` | Operator console (platform realm) — React + Vite | 5174 |
| `landing/` | Public site — Astro + React islands (Arabic at `/`, English at `/en/`) | 4321 |
| `packages/ui` | `@clinic/ui` — the shared kit (components, tokens, themes, test-kit arch checks) | — |
| `e2e/` | Playwright against the built images (`docker compose`) | — |
| `deploy/` | Caddy, Compose, backups, deploy / rollback scripts, observability stack | — |

Root npm workspaces: `client`, `admin`, `landing`, `packages/*`. `server/` and `e2e/` install on their own.

## Server (`server/src`)

- **Entry and mount order** — `app.ts` (request context → helmet → CORS → i18n → webhooks *before* `express.json` →
  rate limits → body parsers → access log → audit → health → routers; specific routers before generic ones, e.g.
  `/api/v1/appointments/:appointmentId/invoice` before `/api/v1/appointments`), `server.ts` (process, workers,
  schedulers, lifecycle steps). Other routers: `platform.router.ts` (`/api/v1/platform`, operator realm),
  `public.router.ts` (`/api/public`, own CORS, proof of work), `internal.router.ts` (`/internal/*`, proxy only).
- **Modules** — `modules/<m>/<m>.{routes,controller,service,repository,validator,constants}.ts`
  (`tests/architecture/layering.test.ts` requires the set). Prisma only in repositories.
- **Seams** (a module registers by importing its own hooks file from its routes file — a file nothing imports does
  nothing, silently):
  - clinical hooks — `shared/clinical-hooks.ts` (`registerClinicalHooks`, finding suggestion / tooth reading sources;
    `dental.hooks.ts`, `treatment-plan.hooks.ts`, `derm` hooks);
  - planned work on the chart — `shared/planned-work.ts`;
  - patient hub — `modules/patient/patient.{timeline,summary,tooth-history}.ts` registrations;
  - follow-ups — `modules/follow-up/follow-up.sources.ts` (`registerFollowUpSource`);
  - bell alerts — `modules/user/user.alerts.ts`;
  - Today card fields — `modules/appointment/appointment.today.ts` (`registerTodayCardField`, e.g. `invoice.hooks.ts`,
    `prescription.today.ts`);
  - events — `shared/appointment-events.ts`, `shared/message-events.ts`;
  - specialty starter content — `shared/specialty-seeders.ts` (`registerSpecialtySeeder`; several seeders may share a
    slug since 053 — `derm.seed.ts`, `drug-catalog.seed.ts` and `prescription-set.seed.ts` per dental slug);
  - daily lifecycle — `modules/lifecycle` (`registerLifecycleStep`, imported only by `server.ts` and
    `cli/lifecycle-tick.ts`);
  - report events (print / PDF records) — `/api/v1/report-events` in `clinical-exchange`;
  - check-in payment gate — `shared/checkin-payment.ts` (039/049: billing registers `invoiceService.checkInPaymentDue` in
    `invoice.hooks.ts`; also `walkInVisitPaymentDue` and `assertWalkInFeeSet`; a CLI without billing hooks checks in as
    before);
  - arrival category — `shared/arrival-category.ts` (054: `registerArrivalCategory` / `decideArrival`; the encounter
    module registers it in `encounter.arrival.ts`, the appointment module calls it without importing encounters);
  - treatment-session plan — `shared/session-plan.ts` (056: `registerSessionPlanLookup` / `assertSessionPlan`, so
    appointments and encounters never import treatment plans);
  - clinic e-invoicing — `shared/einvoice-hooks.ts` (063: `runBeforeIssue`, `runOnIssued`, `runDocumentsOf`; invoice and
    credit-note issue call it, `modules/clinic-einvoice/hooks.ts` registers it, billing never imports the module);
  - clinic currency digits — `shared/currency-context.ts` (045: the clinic's money digits in the request context,
    `setOrganizationLoader`, `clinicDigits` / `toUnits` / `fromUnits`; a clinic context without loaded digits throws
    under test).
- **Access** — `config/permissions.ts` (`PERMISSION_MATRIX`, `DEFAULT_ROLE_GRANTS`, `OWNER_ONLY_RESOURCES`, scopes),
  `config/platform-permissions.ts`, `config/support-session.ts`; middleware `role.middleware.ts`
  (`requirePermission*`), `auth.middleware.ts`, `tenant-status.middleware.ts`, `step-up.middleware.ts`.
- **Plans and modules** — `config/modules.ts` (essential / records / tool modules, specialties core / dentistry /
  dermatology; `moduleOf(resource)`), `modules/entitlement`, `modules/plan`, `modules/limit`, `modules/feature-flag`.
- **Audit** — `modules/audit/audit.registry.ts` (`readSubs`, `softDelete`, `selfAudited`), `middleware/audit.middleware.ts`.
- **Tenancy** — `config/db.ts` (application client as `clinic_app`, `runAsOrganization`), `config/db-bypass.ts`
  (cross-organisation, allow-list in `tests/architecture/bypass-usage.test.ts`), `shared/tenant-tables.ts` (every
  table classified KEEP / DELETE / NOT_EXPORTED), `shared/tenant-status.ts`, `shared/cache.ts` (`cacheKey(orgId, …)`).
- **Rules mirrored on the client** (change both sides, keep the fixture green): `shared/billing-math.ts`,
  `shared/money.ts`, `shared/coverage.ts`, `shared/visit-category.ts`, `shared/intake.ts`, `shared/perio.ts`,
  `shared/message-placeholders.ts`, `shared/report-periods.ts`, `shared/segment-filters.ts`, `shared/arabic.ts`,
  `shared/teeth.ts`, `shared/dose.ts` + `shared/prescription-safety.ts` (053, mirrors in
  `client/src/components/prescriptions/`) — fixtures in `server/tests/fixtures/*-reference.json` (billing, intake,
  perio, perio-assessment, dental-rules, visit-category, countries, report-periods, segment filters, placeholders, dose,
  prescription-safety).
- **Prescriptions (053)** — `modules/prescription` (three routers: `/encounters/:encounterId/prescriptions`,
  `/patients/:patientId/prescriptions`, `/prescriptions`; `prescription.hooks.ts` on visit cancel, `prescription.timeline.ts`;
  phase 1b: `prescription.summary.ts` (hub key `prescriptions`), `prescription.today.ts` (Today field `prescriptions_ready`),
  `POST /prescriptions/:id/send[/preview]` through `modules/message`) and `modules/drug-catalog` (`/drug-catalog`,
  `drug-catalog.seed.ts`); phase 1b `modules/prescription-set` (`/prescription-sets`, `/manage`, `prescription-set.seed.ts`);
  the patient's allergy status and pregnancy flag in `modules/patient/patient.rules.ts` (`resolveAllergyStatus`,
  `checkPregnancy`); client `components/prescriptions/` (with `SetChips`, `SaveSetDialog`, `ChildDoseHint`, `SendDialog`,
  `RecentPrescriptionsCard`, `OnCourseChip`), `reports/PrescriptionReport.tsx`, `pages/{AdminDrugs,AdminPrescriptionSets}.tsx`.
- **Newer modules** (one line each; the `# NNN` block of `CLAUDE.md` has the detail):
  - `modules/clinic-einvoice` (063) — ZATCA Phase 1 + 2 for the clinic's own invoices and credit notes: `gate`, `strategy`,
    `documents`, `onboarding`, `report` (`runReportTick`), `notices`, `queue` (`einvoice:tick`), `hooks`; routes at
    `/api/v1/einvoicing`; reuses `shared/einvoicing/`; CLI `src/cli/einvoice-tick.ts`;
  - `modules/additional-cost` (058) — cost requests, consent, approval, effect on the plan, expiry (lifecycle step
    `additional-costs`); client page `/billing/approvals`;
  - `modules/waiting-display` (044) — hall-screen links (`authenticateDisplay`, `Authorization: Display <key>`, registered on
    `GET /appointments/calls` before `authenticate`);
  - `modules/dev` + `shared/dev-clock.ts` (055) — development only: `DEV_TIME_TRAVEL=true` with `NODE_ENV=development`
    mounts `GET/PUT/DELETE /api/v1/dev/clock`; never in production;
  - `modules/cash-count` (v1.63.13) — cash counts, the custody lock shared with payments and refunds; client `pages/CashCounts`;
  - `modules/visit-document` (v1.63.14, §29) — medical report, review notice, doctor's report; client
    `components/visit-documents/`.
- **Logging** — `config/logger.ts`, `shared/log/events.ts` (`logEvent`), `shared/redact.ts`.
- **Jobs and CLIs** — `shared/queue.ts` (BullMQ), `src/cli/*-tick.ts --at <ISO>` run one tick of a scheduler;
  `src/cli/{bootstrap,demo-clinic,platform-bootstrap,db-roles,rls-check,identity-check}.ts`.
- **Migrations** — `server/prisma/migrations/<timestamp>_<slug>/migration.sql` (hand-checked; data steps inside),
  rollback scripts in `server/prisma/rollback/`, roles in `prisma/roles.sql` + `src/cli/db-roles.ts`.

## Contract tests to update with routes

- `server/tests/rbac/matrix.test.ts` — one row per clinic route (role × expected status);
- `server/tests/architecture/auth-matrix.test.ts` — `CONTRACT` (authenticated) and `PUBLIC` lists;
- `server/tests/platform/routes.fixture.ts` — `PLATFORM_ROUTES` and its `CONTRACT`;
- `server/tests/migrations/*-grants.test.ts` — the replay of a permission data step.

## Clinic app (`client/src`)

- Routes `App.tsx` (lazy pages, `RequirePermission`, catch-all not-found), menu `layout/navigation.ts`, shell
  `layout/{AppShell,Sidebar,TopHeader}.tsx`, workspace tabs `WorkspaceLayout`.
- Permissions in the UI `hooks/usePermissions.ts` (`can`, `canFully`, `isProvider`), modules `hooks/useEntitlements.ts`
  (`hasModule`).
- API — axios only in `api/client.ts` (memory token, single-flight refresh under a Web Lock); helpers `api/*.ts`.
- Kit `components/ui` = `@clinic/ui`; feature components under `components/<area>/`; reports `reports/`.
- Locales `public/locales/{en,ar}/{translation,help}.json`; help topics `components/help/helpTopics.ts`.

## Console (`admin/src`) and public site (`landing/src`)

- Console: `pages/`, `permissions.ts` (mirror of the platform permissions), `api/`, `components/`.
- Site: `pages/`, `islands/` (React islands), `i18n/{en,ar}.ts`, `data/` (snapshot), `scripts/` (claims, budget).

## Kit (`packages/ui`)

- `src/` components, `styles/tokens.css` + `styles/themes.css` (light / dark), `theme/theme-init.js`,
  `test-kit/arch-checks.ts` (raw tags, tokens only, locale parity, kit keys, Gregorian dates).
- `cn()` joins classes without merging conflicts — a later utility does not override an earlier one of the same kind;
  to hide a kit button responsively, hide a wrapper element.
