# Feature Backlog — Spec Kit features mapped from the MVP Specification

Each row is one `/speckit-specify` run. Work them **in order** — later features depend on the
schema, RBAC and test harness introduced by the earlier ones. Feature numbers are indicative; Spec Kit
assigns the next free `NNN` when the feature is created and the `git` extension names the branch to
match (`NNN-short-name`).

> **Numbering note (2026-09-21)**: `002-design-system-adoption` was inserted after feature 001 shipped, shifting every later feature by one. The frozen artifacts under `specs/001-foundation-hardening/` still use the old numbers (002 = rbac, 003 = audit, 004 = auth, 005 = rooms, 006 = appointments, 007 = patient-timeline, 012 = billing).
>
> **Numbering note (2026-09-27)**: the Clinic Step Audit (`docs/audits/2026-09-27-step-audit.md`) is implemented first as 013–015, shifting billing and everything after it by three (billing 013 → 016, communication 014 → 017, segmentation 015 → 018, reporting 016 → 019, pilot-readiness 017 → 020, periodontal 018 → 021). Artifacts under `specs/001`–`012` that say "013" for billing mean 016.
>
> **Numbering note (2026-09-29)**: the owner's chart and clinical-findings roadmap goes in after 015 and before billing, as 016 advanced-dental-chart, 017 clinical-findings, 018 guided-visit and 019 periodontal-charting. Periodontal charting was post-MVP 021 and is now 019. Everything after it shifts by four: billing 016 → 020, communication 017 → 021, segmentation 018 → 022, reporting 019 → 023, pilot-readiness 020 → 024. Artifacts under `specs/001`–`015` that say "016" for billing mean 020, "017" for communication means 021, and "019" for reporting means 023.
>
> **Numbering note (2026-10-01)**: `020-front-desk-intake` (visit intake and the receptionist's follow-up list, spec only) and `021-clinical-depth-patient-hub` (owner decision: every feature of React-Advanced-Odontogram and periodontalchart-online.com, the patient hub, the appointment ↔ visit cycle, print / exchange / research analytics — one feature) go in before billing. Everything after them shifts by two: billing 020 → 022, communication 021 → 023, segmentation 022 → 024, reporting 023 → 025, pilot-readiness 024 → 026. Artifacts under `specs/001`–`019` that say "020" for billing mean 022, "021" for communication means 023, "023" for reporting means 025.
>
> **Numbering note (2026-10-12)**: the SaaS roadmap (`docs/saas-docs/ROADMAP_AND_IMPLEMENTATION.md`) starts at 027. The owner split its 027 in two — **027 platform-core** (tenancy, platform realm, console, lifecycle, support tools) and **028 platform-commerce-growth** (plans, entitlements, registry, leads, impersonation, announcements) — so every later roadmap number shifted by one: landing/onboarding 028 → 029, subscription billing 029 → 030, data lifecycle/domains 030 → 031, identity memberships 031 → 032, second specialty 032 → 033. The roadmap's "MVP v1.19" for the SaaS amendment was **v1.22** (024–026 used v1.19–v1.21) and its "constitution 1.2.0" was **1.3.0**.
>
> **Numbering note (2026-10-18, constitution 1.4.2)**: production-observability (not on the roadmap) took **029**,
> interleaved before the public site — so every roadmap number above shifts by one *more* from this point on:
> landing/onboarding 029 → **030**, subscription billing 030 → **031**, data lifecycle/domains 031 → **032**,
> identity memberships 032 → **033**, second specialty 033 → **034**. Where `docs/saas-docs` says 028–032, read
> **030–034** (one more than the 2026-10-12 note alone gives).
>
> **Numbering note (2026-10-19, constitution 1.4.3)**: dark mode took **030** (owner: build and merge every remaining
> feature), so the SaaS features shift by one more: public site/onboarding **031**, subscription billing **032**, data
> lifecycle/domains **033**, identity memberships **034**, second specialty **035**. Where `docs/saas-docs` says 028–032,
> read **031–035**. The prompt headings below keep their historical numbers; the table is authoritative.

Every prompt below already cites the sections of `docs/mvp-specification-v1.md` it implements and the
`phases.md` items it covers — keep that when you paste it. Read the cited sections before running
`/speckit-plan`.

| # | Feature | Spec §§ | phases.md items covered |
|---|---|---|---|
| 001 | foundation-hardening ✅ *implemented 2026-09-21 (branch `001-foundation-hardening`)* | §2, §3, §19, App. A; rules §5 | Phase 0 "Database Schema Design" (baseline), Phase 1 ⚠ items (migrations, validators), Phase 6 "Redis caching" groundwork |
| 002 | design-system-adoption ✅ *implemented 2026-09-21 (branch `002-design-system-adoption`)* | §3 (Frontend Structure), App. A; rules §3 | Phase 1: Design system components ⚠ (Modal/Table/Badge/Card), UI layout polish; UI foundation for Phases 2–5 |
| 003 | rbac-permissions ✅ *implemented 2026-09-21 (branch `003-rbac-permissions`)* | §6, §20, App. A | Phase 1: Permission middleware (RBAC); Users & Roles ⚠ (User–Role relation) |
| 004 | audit-log ✅ *implemented 2026-09-21 (branch `004-audit-log`)* | §17, §19, §2 | Phase 1: Audit log middleware |
| 005 | auth-refresh-tokens ✅ *implemented 2026-09-22 (branch `005-auth-refresh-tokens`)* | §6 (Authentication Flow, rules 7–8), App. B | Phase 1: Authentication ⚠ (refresh token / Redis / lockout / reset) |
| 006 | branch-rooms-hours-holidays ✅ *implemented 2026-09-22 (branch `006-branch-rooms-hours-holidays`)* | §5 | Phase 1: Admin — Rooms, Working Hours, Holidays |
| 007 | appointments ✅ *implemented 2026-09-22 (branch `007-appointments`)* | §8, §18, §21 (Appointment), §6 ProviderSchedule | Phase 2: Appointment CRUD, state machine, calendar views, slots, conflict detection, check-in, waitlist |
| 008 | patient-timeline-duplicates ✅ *implemented 2026-09-22 (branch `008-patient-timeline-duplicates`)* | §7 | Phase 2: Patient profile (timeline), duplicate detection |
| 009 | encounters ✅ *implemented 2026-09-22 (branch `009-encounters`)* | §9, §18, §21 (Encounter) | Phase 3: Encounter CRUD, diagnosis, procedure, clinical encounter UI, follow-up |
| 010 | dental-chart ✅ *implemented 2026-09-23 (branch `010-dental-chart`)* | §10 | Phase 3: Dental Chart backend, Odontogram UI, tooth conditions & procedures |
| 010a | dental-chart amendment A — chart quick wins *(on branch `010-dental-chart`)* | §10 v1.2 (Palmer display, condition types, rule 9, bulk endpoint) | Phase 3: Dental Chart UI (Odontogram), Tooth conditions & procedures (extensions) |
| 010b | dental-chart amendment B — procedure kinds drawn on the chart *(on branch `010-dental-chart`)* | §10 v1.2 (`DentalProcedureKind`, `ToothProcedure.kind`, rules 7–8), §12 `Service.dental_kind` | Phase 3: Dental Chart UI (Odontogram), Tooth conditions & procedures (extensions) |
| 011 | treatment-plans ✅ *implemented 2026-09-25 (branch `011-treatment-plans`)* | §11 (v1.2: `dental_kind`, rule 11), §10 rule 7, §18, §21 (Treatment Plan) | Phase 3: Treatment Plan CRUD, phases, planned procedures, state machine, link to procedures |
| 012 | documents ✅ *implemented 2026-09-25 (branch `012-documents`)* | §16 (v1.4) | Phase 3: Document upload |
| 013 | audit-bug-fixes ✅ *implemented 2026-09-27 (branch `013-audit-bug-fixes`)* — the 50 audit bugs + 4 known issues | §5–§11, §16, §17, §18, §20 (MVP v1.5: Scheduled → Checked-in, phone matching) | Phase 6: UI/UX polish, Error handling & edge cases (partial); closes gaps in Phase 2 "Patient CRUD + Search", "Calendar views", "Check-in flow", Phase 3 "Procedure management", "Treatment phases & planned procedures", "Document upload" |
| 014 | workflow-shortcuts ✅ *implemented 2026-09-27 (branch `014-workflow-shortcuts`)* — audit patterns P1–P6 + small step reductions | §3, §5–§11, §16, §20 (MVP v1.6: per-user preferences) | Phase 6: UI/UX polish (partial) |
| 015 | workflow-power-tools ✅ *implemented 2026-09-29 (branch `015-workflow-power-tools`, pending the owner's manual walk)* — the larger audit step reductions | §5, §6, §7, §8, §10, §11, §16 (MVP v1.7) | Phase 6: UI/UX polish (partial) |
| 016 | advanced-dental-chart ✅ *implemented 2026-09-29 (branch `016-advanced-dental-chart`)* — *Basic / Advanced* chart style (side view with roots + top view) and *Pick on chart* | §10, §6 rule 9, §21 (MVP v1.9) | Phase 3: Dental Chart UI (Odontogram) extension; tooth entry in Procedure management, Treatment phases, Document upload |
| 017 | clinical-findings ✅ *implemented 2026-09-30 (branch `017-clinical-findings`, pending the owner's manual walk and Arabic-name review)* — bilingual catalogue, findings with certainty and teeth | §9, §7, §10, §19, §20, §21 (MVP v1.10) | Phase 3: Diagnosis management extension, Clinical findings |
| 018 | guided-visit ✅ *implemented 2026-09-30 (branch `018-guided-visit`, pending the owner's manual walk)* — visit steps, embedded chart, visit summary | §9, §18 (MVP v1.11) | Phase 3: Clinical encounter UI extension, Guided visit |
| 019 | periodontal-charting ✅ *implemented 2026-09-30 (branch `019-periodontal-charting`, pending the owner's manual walk)* — perio exams, keyboard entry grid, graph, summary, compare (was post-MVP 021) | §10, §18, §19, §20, §21 (MVP v1.12) | Phase 3: Periodontal charting |
| 020 | front-desk-intake ✅ *implemented 2026-10-01 (branch `020-front-desk-intake`, merged into `master`, pending the owner's manual walk)* — visit intake (vital signs) recorded by the front desk on the appointment and carried into the visit; receptionist *Follow-ups* list | §7, §8, §9, §19, §20, §21 (MVP v1.15) | Phase 6: UI/UX polish (front-desk workflow) |
| 021 | clinical-depth-patient-hub ✅ *implemented 2026-10-06 (branch `021-clinical-depth-patient-hub`, merged into `master`, pending the owner's quickstart walk)* — every feature of React-Advanced-Odontogram and periodontalchart-online.com, patient hub, appointment ↔ visit cycle and *Today* board, print / exchange / research analytics | §5–§10, §16–§21, §23 (MVP v1.16) | Phase 2: Patient profile page, Check-in flow; Phase 3: Dental Chart UI, Tooth conditions & procedures, Clinical encounter UI, Follow-up scheduling, Periodontal charting (extensions); Phase 6: UI/UX polish (partial) |
| 022 | services-billing-payments ✅ *implemented 2026-10-07/08 (branch `022-services-billing-payments`, merged into `master`; no-charge visits + credit due follow-up `bugfix/no-charge-visits` merged 2026-10-08)* | §12, §18, §21 (Billing) (MVP v1.17) | Phase 4: all items |
| 023 | communication-center ✅ *implemented 2026-10-08 (branch `023-communication-center`, merged into `master`; MVP v1.18)* | §13, §21 (Communication) | Phase 5: templates, manual send, history, WhatsApp, Bull jobs, reminders, notifications |
| 024 | segmentation-consent ✅ *implemented 2026-10-08 (branch `024-segmentation-consent`, merged into `master`; MVP v1.19)* — saved segments, filter engine, preview, CSV export, campaigns, consent method, WhatsApp stop replies | §14, §13, §17–§21, §23 (MVP v1.19) | Phase 5: Marketing consent, segmentation engine |
| 025 | reporting-dashboard ✅ *implemented 2026-10-08 (branch `025-reporting-dashboard`, merged into `master`; MVP v1.20)* | §15 | Phase 5: Daily dashboard, revenue / appointment / patient reports |
| 026 | pilot-readiness ✅ *implemented 2026-10-09/11 (branch `026-pilot-readiness`, merged into `master`; MVP v1.21)* — security baseline, cookie sessions, observability, object storage, backups, deployment, CI + E2E critical path, performance budgets, client error states, patient import, demo clinic, in-app help, pilot runbook | §2, §3, §6, §7, §15, §16, §17, §19–§22, §24 Phase 6, App. B (MVP v1.21) | Phase 6: all remaining items (the pilot week itself is the owner's) |
| 027 | platform-core ✅ *implemented and merged into `master` (2026-10-12, T001–T103)* — tenancy hardening, tenant lifecycle, per-tenant channels, platform realm with a second factor, operator console (`admin/`), usage, support tools, health, platform audit, shared `packages/ui` | §25 part 1 (new), §5, §6, §13 r21, §17, §19, §20, §23, App. B (MVP v1.22) | Phase 7: all items |
| 028 | platform-commerce-growth ✅ *implemented and merged into `master` (2026-10-17, T001–T113; owner walks pending)* — plans, limits, entitlements, module registry, flags, trials, specialty registry, leads and demand, support sessions, announcements, MFA for clinic Owners/Admins | §25 part 2, §26 part 1, §5, §6, §17, §19, §20 (MVP v1.23) | Phase 8: all items except the public API and site |
| 029 | production-observability ✅ *implemented 2026-10-18 (branch `029-production-observability`; MVP v1.24)* — gap audit against the logging playbook, schema completion (service/env/version, event catalogue), job/outbound/security-event coverage, safety (masking, patient guard, two leaks fixed), optional self-hosted Loki + Alloy + Grafana stack, day-one alerts, heartbeat, owner-only production drill | §17 rule 10, §22 (reliability), §3 O3–O4, App. B (MVP v1.24) | Phase 8b: all items |
| 030 | dark-mode ✅ *implemented and merged 2026-10-19 (branch `030-dark-mode`; MVP v1.25)* — client + admin console + shared `packages/ui`: token-based dark theme, Light / Dark / System per person, no flash on load, light islands for clinical charts and print | §3 (Theming Amendment), §6 rule 9, §25 PlatformAdmin, §23 (MVP v1.25) | Phase 8c: all items |
| 031 | public-site-onboarding *proposed* (numbered 029, then 030, before observability and dark mode took those) — A: `landing/` (Astro + React islands) specialty journey, demand capture, public API; B: sign-up, verification, onboarding checklist, invitations | §26 part 2, §6 | Phase 8: Public API, Public site; Phase 9: Self-service sign-up, Onboarding checklist, Staff invitations |
| 032 | subscription-billing *proposed* — subscriptions, KSA gateway, dunning, operator ZATCA e-invoices, revenue metrics | §25 part 3, §18 | Phase 9: Subscription billing, Payment gateway, Dunning, Operator e-invoices, Revenue metrics |
| 033 | tenant-data-lifecycle-domains *proposed* — whole-tenant export and deletion, subdomains, custom domains | §25 part 4, §5 | Phase 10: Tenant export, Tenant deletion, Tenant domains |
| 034 | identity-memberships *proposed* — one sign-in, memberships per clinic, clinic chooser | §6, §5 | Phase 10: Identity memberships |
| 035 | second-specialty *proposed* — first non-dental module, chosen from measured demand | §27 (new) | Phase 11: all items |

Phase 6 (polish, security audit, seeding, deployment, pilot) is the final MVP feature, `026-pilot-readiness`. Phases
7–11 (features 027–035, with 029 observability and 030 dark mode interleaved) are the SaaS platform.

**SaaS roadmap (owner decisions 2026-10-12)**:
- **Separate front-ends:** `client/` stays the clinic app; the operator console is `admin/` (Vite + React, its own
  address); the public site is `landing/` (Astro + React islands). All three use the shared `packages/ui` design system
  under root npm workspaces; `server/` stays outside the workspaces.
- **Split 027:** platform-core first (milestone M2), commerce and growth in 028 (M3).
- **Decisions one by one:** every open item of `docs/saas-docs` ROADMAP §6 is put to the owner in `/speckit-clarify`.
- **Stop before implementing:** each SaaS feature is taken through specify → clarify → MVP and constitution amendments →
  plan → tasks → analyze, then stops before `/speckit-implement`, which the owner starts.

**Chart and clinical-findings roadmap (owner decisions 2026-09-29)**: 016–019 come from the owner's review of
a teammate's prototype (`dental-chart/`, untracked and git-ignored, a separate repo). Its **code is not reused**:
it is buggy, with DOM scraping of a library, hex CSS, English only, no RTL and wrong Universal letters for 81–85.
It is a UX reference for the side-view tooth chart and the visit diagnosis screen.

The owner decided:
- **Advanced chart:** each tooth is drawn as a side view with roots **plus** a five-surface top view. Basic stays
  today's arch.
- **Style choice:** a per-user preference, `chart_style`.
- ***Pick on chart*** in the tooth fields of the procedure, planned-procedure and document dialogs.
- **Findings catalogue:** dental ICD-10 (K00–K14) plus clinic entries in EN/AR.
- **Finding lists:** four (diagnoses, symptoms, signs, chronic conditions). A chronic condition is added to the
  patient's record.
- **Guided visit:** steps that never block *Complete visit*.
- **Perio:** "core + history" — six-site probing depth, gingival margin, bleeding and suppuration; mobility and
  furcation; dated exams with compare. Plaque/gingival indices and 2017 staging/grading are out of scope.
- **Artwork:** side-view art ported (MIT © 2026 Zoltán Dul) from `ZoliQua/React-Advanced-Odontogram` into a
  generated source file. The package itself is still not embedded (see the 010a/010b notes).
- **Stop before implementing.** Each of 016–019 is taken through specify → clarify → MVP spec amendment →
  plan → tasks → analyze, then **stops before `/speckit-implement`**, which the owner starts per feature.
- **Branches and versions:** the branches are chained (`016` from `master`, `017` from `016`, and so on)
  because each MVP spec amendment builds on the previous one (v1.9 → v1.12). They are merged in order.

---

## Ready-to-paste prompts

### 001 — foundation-hardening

```
/speckit-specify Foundation hardening: bring the existing server and client into compliance with the constitution before new modules are added — implements Spec §2 (tech stack), §3 (module structure), §19 (database design & migrations) and Appendix A; covers phases.md Phase 0 "Database Schema Design (DDL/Prisma)" baseline and the ⚠ items in Phase 1. Scope: (1) create a baseline Prisma migration from the current schema and switch from `prisma db push` to `prisma migrate dev`; (2) add a repository layer (`*.repository.ts`) to the auth, organization, branch, role, user and patient modules so Prisma is called only from repositories, and add validators to every write endpoint; (3) route every response — including validateRequest, auth/role middleware and errorHandler — through utils/response.ts; (4) move express, cors, dotenv, bcryptjs and jsonwebtoken from devDependencies to dependencies; (5) add a shared axios instance in client/src/api/ with base URL from VITE_API_URL and remove hardcoded API_URL constants; (6) replace raw <input>/<select>/<button> tags in PatientsList, AdminUsers, AddPatient, MainLayout and ErrorBoundary with design-system components (adding a Select primitive); (7) bring the ar locale to parity with en (appointments, users, roles, settings namespaces) and localise express-validator messages; (8) set up the test harness — Jest + Supertest for the server against a test database, Vitest + React Testing Library for the client — with at least one passing test per existing module; (9) protect POST /api/v1/organizations with authentication. No new business features.
```

### 002 — design-system-adoption

```
/speckit-specify Design system adoption: rebuild the client's visual layer on the element vocabulary of the reference front-end (ClinicHub-Front — design-system.css tokens and site.css shell/page patterns) with the project's blue palette and the Cairo typeface — implements MVP Spec §3 Frontend Structure and Appendix A, docs/rules.md §3; covers phases.md Phase 1 "Design system components" ⚠ and "UI layout & routing skeleton". Tokens (colours, type scale, spacing, radii, shadows), Cairo self-hosted (400–700), full primitive kit (Badge, IconWrapper, Card, StatCard, PageHeader, TableCard, FilterBar, Textarea, Toggle, Modal, Pagination, Avatar, Timeline, DetailCard, Toast, EmptyState, Skeleton), 264px sidebar + 64px header shell, auth ticket card, restyle of the seven existing screens without behaviour change, developer gallery in en/ar. Not in scope: new business features, Bootstrap, dark mode.
```
### 003 — rbac-permissions

```
/speckit-specify Role-based access control — implements Spec §6 Module 2 (Role, Permission, UserRole, RolePermission entities; default roles Owner/Admin/Doctor/Assistant/Receptionist/Accountant; business rules 1–5) and §20 Permission Matrix including the (a) own-records-only and (b) limited-view qualifiers; covers phases.md Phase 1 "Permission middleware (RBAC)" and the Users & Roles ⚠ (User–Role relation not in DB schema). Add the permission tables and seed the default system roles per organisation, include role slugs in the JWT payload, implement requirePermission(resource, action) for real, expose GET /api/v1/permissions and PUT /api/v1/roles/:id/permissions and PUT /api/v1/users/:id/roles, and add an admin UI to assign roles and view the permission matrix. Every existing route must be guarded according to §20.
```

### 004 — audit-log

```
/speckit-specify Audit log — implements Spec §17 Module 13 (AuditLog entity, changes JSON structure, immutable write-only storage, middleware capturing all writes, login/logout and sensitive reads, non-blocking queued writes) with the §19 indexes; covers phases.md Phase 1 "Audit log middleware". Introduce Winston for structured logging and Bull (Redis) for the non-blocking audit queue, persist entries with before/after diffs (never password fields), expose the three GET /api/v1/audit-logs endpoints restricted to Owner/Admin, and add an admin Audit Log page with filters by entity, user and date.
```

### 005 — auth-refresh-tokens

```
/speckit-specify Complete the authentication flow — implements Spec §6 Authentication Flow (15-minute access token + 7-day refresh token stored in Redis), business rules 7 (password complexity) and 8 (lock account for 15 minutes after 5 failed logins), and the endpoints POST /api/v1/auth/refresh, /logout, /forgot-password, /reset-password; covers phases.md Phase 1 "Authentication logic (JWT)" ⚠ (access token only, no refresh token / Redis storage). Client: silent token refresh in the axios interceptor, logout everywhere, forgot/reset password pages.
```

### 006 — branch-rooms-hours-holidays

```
/speckit-specify Branch rooms, working hours and holidays — implements Spec §5 Module 1 (Room, WorkingHours, Holiday entities; business rules 2–7; the rooms, working-hours and holidays endpoints); covers phases.md Phase 1 "Admin — Rooms, Working Hours, Holidays". Include validation that break times fall inside opening hours and that working-hour ranges do not overlap, soft-delete for rooms, and an admin settings UI for all three.
```

### 007 — appointments

```
/speckit-specify Appointment management — implements Spec §8 Module 4 (Appointment and Waitlist entities, status state machine with the valid-transitions table, business rules 1–9, calendar views, all appointment and waitlist endpoints, Redis caching strategy), §18 state-machine summary and §21 Appointment edge cases 1–8; covers phases.md Phase 2 "Appointment CRUD", "Appointment state machine", "Calendar views (daily/weekly)", "Available slots calculation", "Conflict detection (provider + room)", "Check-in flow" and "Waitlist (basic)". Include ProviderSchedule from §6 as the source of provider availability, slot generation from service duration or provider slot_duration, blocking of bookings outside working hours / on holidays / in the past, provider and room conflict detection with Admin override, reschedule = cancel + create linked via rescheduled_from, and daily/weekly calendar UI grouped by provider or room.
```

### 008 — patient-timeline-duplicates

```
/speckit-specify Patient unified timeline and duplicate detection — implements Spec §7 Module 3 "Unified Patient Timeline" (summary card with alerts and balance, chronological timeline, quick actions), business rules 3 (duplicate warning on phone + first_name + last_name), 5 (last_visit_date) and 7 (allergy/chronic-condition alerts), endpoints GET /api/v1/patients/:id/timeline and GET /api/v1/patients/duplicates, and the §7 Redis caching strategy; covers phases.md Phase 2 "Patient profile page" ⚠ (skeleton only) and "Duplicate patient detection".
```

### 009 — encounters

```
/speckit-specify Visit / encounter management — implements Spec §9 Module 5 (Encounter, Diagnosis, Procedure entities; encounter flow; business rules 1–9 including appointment auto-transitions and price snapshots; all encounter, diagnosis and procedure endpoints), the Encounter row of §18 and §21 Encounter edge cases 1–4; covers phases.md Phase 3 "Encounter CRUD", "Diagnosis management", "Procedure management", "Clinical encounter UI" and "Follow-up scheduling". Only providers may create or complete encounters; completing an encounter completes the appointment and updates the patient's last_visit_date.
```

### 010 — dental-chart

```
/speckit-specify Dental module — implements Spec §10 Module 6 (DentalChart, ToothRecord, ToothCondition, ToothProcedure entities; Universal tooth numbering with optional FDI mapping; tooth surfaces M/O/D/B/L/I; business rules 1–7; all dental endpoints) as a plugin on the core clinical engine from §9; covers phases.md Phase 3 "Dental Chart backend", "Dental Chart UI (Odontogram)" and "Tooth conditions & procedures". Auto-create the chart with 32 present teeth on the first dental encounter, link dental procedures to teeth, and render an interactive odontogram in the patient profile.
```

### 010a — dental-chart amendment A: chart quick wins (run on branch `010-dental-chart`)

```
/speckit-specify Dental chart amendment A — extends feature 010 per MVP Spec §10 v1.2: (1) Palmer (Zsigmondy) as a third display-only label mode next to Universal and FDI, remembered per device (quadrant + 1–8, A–E for deciduous teeth); (2) a whole-mouth summary panel derived from the loaded teeth (present, missing, implants, teeth with active conditions by type); (3) selecting several teeth on the odontogram (Ctrl/Cmd+click, keyboard) with quick filters (upper, lower, each quadrant, anterior, posterior, clear) and an "Add condition to selected" action; (4) POST /api/v1/dental-charts/:id/conditions/bulk (§10 rule 9: one whole-tooth condition for several teeth of the chart, all-or-nothing, one audit entry per condition, dental_chart:write); (5) the v1.2 ToothConditionType values pulpitis, pulp_necrosis, periapical_lesion, root_caries, attrition, abrasion, abfraction, calculus, discoloration, resorption, retained_root. Covers phases.md Phase 3 "Dental Chart UI (Odontogram)" and "Tooth conditions & procedures" (extensions). Add the requirements to specs/010-dental-chart/spec.md as new FRs after FR-025.
```

### 010b — dental-chart amendment B: procedure kinds drawn on the chart (run on branch `010-dental-chart`)

```
/speckit-specify Dental chart amendment B — extends feature 010 per MVP Spec §10 v1.2 and §12 v1.2: the DentalProcedureKind enum (filling, sealant, crown, veneer, inlay_onlay, root_canal, post_core, extraction, implant, bridge_abutment, bridge_pontic, scaling, other); ToothProcedure.kind (default other) set from the encounter procedure's `dental.kind`, else from the service's new optional Service.dental_kind; the read-only services catalogue returns dental_kind and the seed maps the default services and adds crown, bridge-unit, implant and fissure-sealant services; the teeth list returns each tooth's non-cancelled procedures {kind, surfaces}; §10 rule 8 — a completed extraction sets the tooth to missing and a completed implant sets it to implant (audited, not reverted on cancel); the odontogram draws existing work by kind on the occlusal view (surface fill, crown ring, veneer arc, pulp mark, pontic, bridge connector between neighbouring same-arch teeth), with legend, tooltip and summary-panel counts; the encounter procedure dialog offers a kind picker pre-filled from the service. Covers phases.md Phase 3 "Dental Chart UI (Odontogram)" and "Tooth conditions & procedures" (extensions). Add the requirements to specs/010-dental-chart/spec.md as new FRs after the 010a ones.
```

### 011 — treatment-plans

```
/speckit-specify Treatment plans — implements Spec §11 Module 7 (TreatmentPlan, TreatmentPhase, PlannedProcedure entities; status state machine Draft→Presented→Accepted→In Progress→Completed with Cancelled; business rules 1–10; all treatment-plan, phase and planned-procedure endpoints), the Treatment Plan and Planned Proc. rows of §18 and §21 Treatment Plan edge cases 1–4; covers phases.md Phase 3 "Treatment Plan CRUD", "Treatment phases & planned procedures", "Treatment plan state machine" and "Link procedures to planned procedures". Completing a procedure in an encounter must mark the linked planned procedure completed and advance the plan status. PlannedProcedure also carries `dental_kind` (§11 v1.2, pre-filled from the service). Per §10 rule 7 and §11 rule 11 (v1.2), the patient's odontogram shows open planned procedures of non-draft, non-cancelled plans as planned work — drawn by kind with a dashed primary outline and light fill, distinct from the neutral dashed outline of impacted/unerupted teeth — behind an Existing / Planned / Both view selector remembered per device, with a Planned legend entry; planned items are returned per tooth only to callers with `treatment_plans:read`. Optional P2: "Plan procedure for selected teeth" using the odontogram multi-select from 010a.
```

### 012 — documents

```
/speckit-specify Documents — implements Spec §16 Module 12 (Document entity; business rules 1–8: JPEG/PNG/PDF/DICOM/TIFF, 20 MB limit, uploads/{org_id}/{patient_id}/{year}/ path, S3-ready storage abstraction, archive instead of delete, private documents visible to providers/admins only; all document endpoints); covers phases.md Phase 3 "Document upload". Documents appear in the patient timeline and X-rays can be tagged with a tooth number.
```

### 013 — audit-bug-fixes

```
/speckit-specify Audit bug fixes — fixes every bug in docs/audits/2026-09-27-step-audit.md (IDs B001-1…B012-7; 7 high) plus the four known issues in docs/status-report.md §5, restoring the behaviour the MVP spec already promises. Implements Spec §5 (rooms, holidays, main branch), §6 (sign out everywhere, role editing), §7 (patient edit, phone-number matching, duplicates, filters), §8 + §18 (v1.5: Scheduled → Checked-in; appointment list view; provider self-schedule; follow-up booking), §9 (notes never lost, cancel procedure, provider-only actions, resume existing visit), §10 (notation-aware tooth entry, chart keeps selection), §11 (cancel item, discount, phase order, patient filter), §16 (upload failures and confirmation, visit link, list columns), §17 (description, entity history) and §20 (actions shown only when the role may perform them); covers phases.md Phase 6 "UI/UX polish" and "Error handling & edge cases" (partial) and closes the gaps in Phase 2 "Patient CRUD + Search", "Calendar views", "Check-in flow" and Phase 3 "Procedure management", "Treatment phases & planned procedures", "Document upload". Each FR cites its audit ID. No new modules.
```

### 014 — workflow-shortcuts

```
/speckit-specify Workflow shortcuts — applies patterns P1–P6 and the small step reductions of docs/audits/2026-09-27-step-audit.md (every S / S–M item assigned to 014) so everyday tasks take fewer clicks without changing any business rule: header patient search and a profile section bar, a segmented-choice primitive replacing short dropdowns, context-aware defaults, context carried between screens, row and calendar-block actions, and "save and add another" series entry. Implements Spec §3 (frontend structure, design system), §5–§11 and §16 user workflows as already specified, §20 (every shortcut gated by the same permissions as the action it replaces); covers phases.md Phase 6 "UI/UX polish" (partial). Each FR cites its audit ID and states the step count before and after.
```

### 015 — workflow-power-tools

```
/speckit-specify Workflow power tools — the larger step reductions of docs/audits/2026-09-27-step-audit.md assigned to 015, per MVP spec v1.7: copy working hours to other days and edit a range across days, multi-day holidays and copying holidays between branches (§5); sign-in after password reset and copying permissions into a new role (§6); next available slot, shaded unavailable cells, drag-to-reschedule and booking straight from a waitlist entry (§8); registering a patient inside the booking dialog (§7/§8); setting one tooth status on several selected teeth and treating a condition straight from the chart (§10); planning from the single-tooth panel and filing the signed acceptance form from the Accept dialog (§11/§16); archive with undo and markers for teeth that have images (§16). Covers phases.md Phase 6 "UI/UX polish" (partial). Every new endpoint is RBAC-guarded per §20 and audited per §17; each FR cites its audit ID.
```

### 016 — advanced-dental-chart

```
/speckit-specify Advanced dental chart — a per-user Basic/Advanced chart style and a "Pick on chart" tooth picker — implements MVP Spec §10 Module 6 (v1.9 amendment: chart styles — Basic is today's occlusal arch, unchanged; Advanced draws every tooth as an anatomical buccal side view with roots (upper roots up, lower roots down) plus a five-surface top view (M/O/D/B/L or I) so surfaces stay visible and clickable; both styles draw the same data (§10 rule 7) and are display-only; Advanced additionally shows root-level detail — root canal fill, post, implant fixture replacing the roots, lesion at the apex, root caries/calculus at the neck, retained root; deciduous teeth sit under/over their permanent successors; the chart is always drawn left-to-right with the patient's right on the viewer's left, also in Arabic), §6 rule 9 (new per-user preference `chart_style` basic/advanced, default basic) and §21 (the picker works for a patient without a chart and for users without dental_chart:read by showing a plain dentition); covers phases.md Phase 3 "Dental Chart UI (Odontogram)" (Advanced style) plus tooth entry in "Procedure management", "Treatment phases & planned procedures" and "Document upload" (*Pick on chart*). Side-view artwork ported (MIT) from ZoliQua/React-Advanced-Odontogram by a one-off extraction script — the package itself is not embedded; the dental-chart/ prototype is a UX reference only. No new endpoints, no schema change, no §20 change.
```

### 017 — clinical-findings

```
/speckit-specify Clinical findings — a bilingual clinical catalogue and teeth on findings — implements MVP Spec §9 Module 5 (v1.10 amendment: Diagnosis gains a kind — diagnosis / symptom / sign / chronic condition — a certainty for diagnoses (suspected / provisional / confirmed), an optional catalogue item with an Arabic name snapshot, and tooth numbers; a chronic-condition finding is added to the patient's chronic conditions (§7) in the same change and audited; new ClinicalCatalogItem entity seeded per organisation with the dental chapter of ICD-10 (K00–K14) plus common dental symptoms, signs and chronic conditions in English and Arabic, searchable by code, English or Arabic name and synonym, clinic entries maintained by administrators, deactivated instead of deleted, free text still allowed), §7 (chronic conditions), §10 (optional *Add to chart*: a mapped finding on teeth creates tooth conditions or statuses through the existing bulk endpoints), §19 (catalogue indexes), §20 (new clinical_catalog resource: read Owner/Admin/Doctor/Assistant, write Owner/Admin) and §21; covers phases.md Phase 3 "Diagnosis management" (extension) and "Clinical findings". Uses 016's *Pick on chart* for finding teeth. The dental-chart/ prototype's diagnosis screen is a UX reference only; its code is not reused.
```

### 018 — guided-visit

```
/speckit-specify Guided visit — implements MVP Spec §9 Module 5 (v1.11 amendment: the visit page shows the encounter flow as steps — Complaint, Findings, Chart, Procedures, Plan, Summary — with completion ticks, never blocking *Complete visit*; the dental chart is embedded in the visit page in the user's chart style instead of a separate window; a visit summary with soft warnings for empty steps before completing) and §18 (encounter flow unchanged); covers phases.md Phase 3 "Clinical encounter UI" (extension) and "Guided visit". Client only — no new endpoints, no schema change, no §20 change. Builds on 016 (chart styles, picker) and 017 (findings).
```

### 019 — periodontal-charting

```
/speckit-specify Periodontal charting — implements MVP Spec §10 Module 6 (v1.12 amendment: new *Periodontal charting* subsection — PerioExam per patient, optionally linked to a visit, draft → completed; per permanent tooth: mobility 0–3, furcation 0–3 per entrance on multi-rooted teeth, skipped for missing/implant teeth; per site (mesio-buccal, buccal, disto-buccal, mesio-lingual, lingual, disto-lingual): probing depth, gingival margin, bleeding on probing, suppuration; clinical attachment level computed, not stored; exam summary — bleeding %, mean depth and attachment, sites ≥ 4 mm and ≥ 6 mm; compare with a previous exam), §18 (PerioExam state machine), §19 (tables and indexes), §20 (new perio_chart resource) and §21; covers phases.md Phase 3 "Periodontal charting" (was post-MVP backlog 021, pulled in by the owner 2026-09-29). Keyboard-first entry in the standard probing order; buccal and lingual graph drawn on 016's side-view artwork. Plaque/gingival indices and 2017 staging/grading are out of scope.
```

### 021 — clinical-depth-patient-hub

The full `/speckit-specify` prompt is the *Input* of `specs/021-clinical-depth-patient-hub/spec.md` (owner decision
2026-10-01: one feature; every extra in scope; 020 stays its own feature and is implemented first).

### 022 — services-billing-payments

```
/speckit-specify Billing and payments — implements Spec §12 Module 8 (Service, ServiceCategory, Invoice, InvoiceItem, Payment entities; invoice status state machine; business rules 1–11 including sequential yearly invoice numbers, 15% VAT default, price snapshots and partial payments; all service, invoice, item and payment endpoints), the Invoice row of §18, the §20 Services/Invoices/Payments rows and §21 Billing edge cases 1–6, as MVP amendment v1.17; covers phases.md Phase 4 (all items: service catalogue and categories, invoice generation and items, invoice state machine, payment recording, partial payments, patient balance tracking, refunds, invoice ↔ treatment plan linking, billing UI pages, patient financial summary). Builds on 021: invoices are generated from an encounter (its performed procedures, priced from their snapshots) or from a treatment plan (per phase or whole plan); the encounter's fixed visit category (new consultation / follow-up within the clinic's follow-up window) decides the consultation charge; the patient's current coverage (cash, discount %, insurance with co-pay % and medication co-pay %) splits each invoice into the patient's share and the insurance company's share, an expired card falls back to cash with a warning, and insurance shares are tracked per company as receivables (claims submission stays out of scope); the patient's debt fills 021's reserved places (hub header balance, pre-visit patient card, Overview); *Create invoice* in the visit's *Next steps* panel; *Record payment* from the hub and the dashboard waiting list's *Done* cards; the doctor card's *My income* button opens the provider's billed and collected totals for a period. Service create/update and the services admin UI include the optional `dental_kind` (§12 v1.2) and the free-text Service status becomes an enum (constitution Known drift). Receipts and invoices print as bilingual PDFs through 021's report pipeline. Every route RBAC-guarded per §20 and audited per §17; every string in English and Arabic.
```

### 023 — communication-center

```
/speckit-specify Communication center — implements Spec §13 Module 9 (MessageTemplate, Message, Notification entities; placeholders; automated triggers table; business rules 1–9; all template, message and notification endpoints; Redis usage) and §21 Communication edge cases 1–4; covers phases.md Phase 5 "Message templates CRUD", "Message sending (manual)", "Patient communication history", "WhatsApp integration (basic)", "Background job processor (Bull)", "Automated appointment reminders" and "System notifications". Channels are pluggable providers configured by environment variables (WhatsApp Business API, SMS gateway, SMTP); every automated message checks MarketingConsent first and deduplicates by patient + template type + date.
```

### 024 — segmentation-consent

```
/speckit-specify Patient segmentation and marketing consent — implements Spec §14 Module 10 (MarketingConsent and SavedSegment entities; segmentation filter JSON schema and supported fields/operators; business rules 1–6; consent and segment endpoints including preview, export to CSV and bulk send); covers phases.md Phase 5 "Marketing consent management" and "Patient segmentation engine". Marketing campaigns may only target patients with marketing_opt_in = true.
```

### 025 — reporting-dashboard

```
/speckit-specify Reporting dashboard — implements Spec §15 Module 11 (daily dashboard metrics table; revenue, appointment and patient report tables; all /api/v1/reports endpoints; Redis caching strategy) and the Owner workflow from §1; covers phases.md Phase 5 "Daily dashboard", "Revenue reports", "Appointment reports" and "Patient reports". Respect the §20 rule that Doctors see summary-only reports and Accountants see financial reports only.
```

### 026 — pilot-readiness

```
/speckit-specify Pilot readiness — make the finished MVP safe to run one real dental clinic in production — implements MVP Spec §22 (Acceptance Criteria: the 23-step critical path and the module criteria), §24 Phase 6 (Polish & Pilot), §6 Authentication Flow (session transport), §16 (document storage), §2/§3 (deployment), §17/§19 and Appendix B (new environment variables); covers phases.md Phase 6 "End-to-end workflow testing", "Performance optimization", "Redis caching implementation", "Security audit (auth, RBAC, injection)", "Error handling & edge cases" (remaining), "Data seeding for demo", "User documentation / guide", "Deployment configuration" and the preparation for "Real clinic pilot test"; folds in the security baseline assigned to 026 by docs/saas-docs (decision D14: refactors R6, R8, R9 check, R12, R16; D25 refresh-token transport; T15 backups; T16 supply chain; CURRENT_STATE F9, F10, F13). Scope: (1) web security baseline — CORS restricted to configured origins, security headers incl. a CSP, request body size limits, proxy awareness, IP-based rate limits on sign-in, token refresh, forgot-password and reset-password (plus a generous per-IP API ceiling), a bilingual "too many attempts" response; (2) sessions — refresh token moved out of browser storage into an HttpOnly Secure SameSite cookie scoped to the API with a CSRF check on refresh and logout, access token kept in memory, page reload restores the session through refresh; password-reset tokens stored hashed; deactivating a user or changing their password revokes every session (verified by tests); (3) production bootstrap — no default credentials: the first Owner is created by a one-off command that requires a strong password from the operator, and the development seed refuses to run against production; (4) observability — liveness `/health` plus a readiness check of database, Redis and file storage answering 503 when a dependency is down, structured JSON logs with a request id, organisation and user ids and redaction of tokens, passwords, phone numbers, national ids and clinical text, optional error tracking with personal data scrubbed; (5) cache tenancy — every Redis cache key carries the organisation and a two-organisation test proves no cached read crosses tenants (F13); (6) file storage — an S3-compatible storage driver alongside the local one, private bucket, downloads still served only through the authorised endpoints (permission, organisation and private flag checked; no public or long-lived file URLs), and a one-off copy of existing local files into the bucket with verification; (7) backups and recovery — scheduled encrypted database dumps to separate storage with 35-day retention, a restore procedure into a fresh database, and a documented restore drill (target RPO ≤ 15 min with managed point-in-time recovery, RTO ≤ 4 h); (8) deployment — container images for the API and the web client, a single-host pilot topology (reverse proxy with TLS, Postgres, Redis, storage, backup job) that is provider-agnostic because the hosting region decision D3 is the owner's and counsel's, pinned Node version, production environment template, migrations applied on deploy, rollback to the previous image; (9) continuous integration on GitHub — lint, type-check, both test suites against Postgres and Redis, both builds, migration check on an empty database plus schema-drift check, dependency audit failing on high/critical advisories, image build; (10) end-to-end verification — the §22 critical path automated against a running stack in English with an Arabic pass of the key screens, run in CI; (11) performance — budgets for the busiest reads (patient search, calendar day, Today board, patient hub, dashboard, invoice list) at pilot-plus volume (at least 20 000 patients and two years of appointments, visits and invoices) and a client bundle budget, with slow paths fixed until they meet the budget; (12) error handling — the client shows bilingual messages for rate limiting, lost connection, service unavailable / maintenance and session expiry instead of generic failures; (13) demo data — a fictional bilingual demo clinic (staff of every role, patients, appointments, visits with findings, charts, perio, plans, invoices, payments, messages, segments) created by one idempotent command for training and screenshots, refused in production; (14) user guide — a bilingual, task-oriented guide per role (receptionist, doctor, assistant, accountant, owner/admin) covering the critical path, reachable from the application in one or two clicks; (15) pilot runbook — go-live checklist, first-day clinic setup, support and bug intake, incident response (revoke sessions, rotate secrets, restore), and the pilot exit criteria (one clinic, one full week, no Critical/High defect open). Out of scope: tenancy refactors scheduled for 027 (required organisation parameters R1-rest, tenant status enforcement R3, per-tenant messaging credentials R5, impersonation R7), MFA, platform super-admin, self sign-up, legal documents (privacy notice, DPA) and the hosting-provider choice, external penetration test, WhatsApp provider onboarding and the pilot week itself (owner activities). Every new string in English and Arabic; no change to clinical or billing behaviour.
```

Clarification 2026-10-09 (owner): add an Excel/CSV import of the pilot clinic's existing patients (preview, duplicate
and phone checks, apply, undo) — User Story 5 of `specs/026-pilot-readiness/spec.md`.

---

## SaaS platform prompts (027–033)

Source documents for every prompt below: `docs/saas-docs/` (SUPER_ADMIN_SPEC, SAAS_ARCHITECTURE, LANDING_PAGE_SPEC,
SECURITY_AND_COMPLIANCE, AI_BUILD_RULES, ROADMAP_AND_IMPLEMENTATION). Read the numbering note of 2026-10-12 above:
those documents say 028–032 for what is 029–033 here.

### 027 — platform-core

```
/speckit-specify Platform core — tenancy hardening, platform operator realm and read-only operator console — implements MVP Spec §25 Platform (SaaS) Administration (amendment v1.22, part 1) and amends §5 (organisation type, slug, country; status and subscription_plan become platform-owned; POST /organizations moves to the platform), §6 (a separate platform authentication realm with mandatory TOTP MFA), §13 rule 21 (per-tenant messaging channels), §17 (audit_logs.impersonator_id, platform audit log), §19 (new tables and indexes), §20 (platform permission matrix), §23 (multi-tenancy in scope) and App. B; covers phases.md Phase 7 "Tenant isolation hardening", "Platform admin realm", "Tenants console", "Tenant lifecycle" (enforcement + suspend/reactivate), "Usage metering", "Support tools", "Platform health", "Per-tenant messaging channels" and "Separate front-end apps and shared kit". Source documents: docs/saas-docs/ (SUPER_ADMIN_SPEC §1–§9 P0, P1 and the P5 support tools; SAAS_ARCHITECTURE §2–§5, §8, §9; SECURITY_AND_COMPLIANCE §3.3, §5.2, §5.5–§5.7, §8–§9; AI_BUILD_RULES §5). Already done and NOT in scope: the F1/F2 branch-override fix and per-organisation numbering (bugfix/tenant-isolation), organisation-prefixed cache keys, S3 storage, cookie sessions, CORS/rate limits/health (026). P0 user stories first: (1) every tenant repository function takes organization_id as a required argument (today optional in the billing, branch, patient, role and user repositories) with an architecture test that fails on an optional organisation parameter, and every remaining client-supplied branch/room/provider/service/insurer id checked against the caller's organisation (foreign ids answer 404); (2) tenant lifecycle enforcement — organisation status trialing/active/past_due/suspended/cancelled enforced at sign-in, refresh, on every request (suspended = read-only + export, cancelled = owner export only) and in every background job through a forEachActiveOrganization helper, status cached briefly and busted on change; status and subscription_plan removed from the tenant's PUT /organizations/:id and POST /organizations moved to the platform; (3) per-tenant messaging channels — WhatsApp/SMS/e-mail credentials stored encrypted per organisation with the platform default as fallback, the WhatsApp webhook resolving the tenant by phone number id before matching message ids, an SSRF guard on any tenant-configurable outbound URL; (4) audit_logs.impersonator_id (nullable) ready for 028's impersonation. Then P1: (5) a separate platform realm — platform_admins outside every organisation, its own JWT secret and audience, mandatory TOTP with recovery codes, step-up re-authentication for destructive actions, an IP allowlist, roles platform_owner / platform_support / platform_finance / platform_viewer with a replayed platform permission matrix, a tenant token rejected on platform routes and the reverse, first platform owner created by a one-off CLI like 026's bootstrap; (6) operator console screens — overview tiles, tenants list with search/filters/audited CSV export, tenant detail (profile, staff counts and metadata — never patient data, branches, channels status, usage, audit), suspend / reactivate with a reason, sales-led tenant creation through one provisionTenant service reused by seed and boot provisioning, health and BullMQ queues with retry-failed, platform admins management; (7) support tools — reset an owner's password through the existing reset-link flow (the console never sets a password), unlock a locked account, revoke a user's sessions; (8) a daily tenant_usage_daily job (users, providers, branches, patients, appointments, messages per channel, storage bytes, documents); (9) every platform request — reads included — recorded in an immutable platform audit log with actor, role, action, target, tenant, reason, IP and user agent. Front-end split (owner decision): the console is a separate app in a new top-level admin/ folder (Vite + React, its own origin admin.<domain>), sharing the design system with client/ through a new shared package packages/ui (kit components, tokens, Cairo fonts) under root npm workspaces; client/ stays where it is; the server stays outside the workspaces. Out of scope (feature 028): plans, limits, entitlements and the module registry, feature flags, trials, the specialty registry, leads and demand, impersonation sessions, announcements; (029+): the public landing site, self sign-up, subscription billing, tenant export/deletion, domains, identity memberships. Two-tenant isolation tests for every tenant route touched; realm-separation and lifecycle tests; every string in English and Arabic; console follows the same design system, API envelope and click discipline.
```

Owner change 2026-10-12: the user stories were simplified to ten small stories in build order (`specs/027-platform-core/spec.md`).

### 028 — platform-commerce-growth

```
/speckit-specify Platform commerce and growth controls — implements MVP Spec §25 Platform (SaaS) Administration part 2 (amendment v1.23: plans with bilingual names, monthly/yearly prices in SAR, limits and module keys, public flag and retirement, never deleted while in use; limits on users, providers, branches, monthly messages and storage enforced at creation with a translated refusal and an upgrade hint, per-tenant overrides with a reason and an expiry; a module registry naming every capability (core.*, dental.chart, dental.perio, dental.perio.research, clinical.exchange, core.segmentation, core.billing.insurance, core.communication.automations.*) and entitlements = plan features ∩ tenant overrides ∩ organisation specialties ∩ global flags, intersected with role grants in effectivePermissions so the clinic app's menus, tabs and routes follow automatically; requireFeature for sub-features without a permission pair; global and per-tenant feature flags with reason and expiry; trial status, length and extension; support sessions — read-only impersonation with a reason and a time box of at most 60 minutes, full mode only after the clinic Owner approves in the app, a banner in the clinic app, the session checked on every request, audit_logs.impersonator_id filled and both audit logs written, impersonated sessions cannot change passwords, roles, MFA or export; bilingual announcements by audience (all, plans, specialties, tenants) and window shown in the clinic bell through registerAlertSource; optional TOTP for clinic staff, required for Owners and Admins on paid plans; passkeys (WebAuthn) as an additional, phishing-resistant operator factor (027 clarify P5, NIST SP 800-63B-4); PostgreSQL row-level security on the clinical and personal tables with the organisation set per transaction (set_config(..., true), never session-wide on pooled connections) and an audited bypass role for jobs, migrations and the platform realm, before a second paying clinic (027 clarify P1, AWS pooled-model guidance)) and §26 Specialty registry and growth part 1 (body regions, specialties and sub-specialties with lifecycle statuses requested / planned / in_development / beta / partial / available / declined, bilingual summary and coverage (included / not yet), featured flag and order, a status may become available only when its module keys exist; organisation specialties; leads with source, contact, interest, contact and marketing consent with the consent text version, status new → contacted → qualified → demo_scheduled → trial → won / lost / nurture, owner, attribution and timeline; specialty requests and demo requests; dedup on normalised e-mail and phone; merge; erasure on request; a specialty demand view with the PRODUCT_VISION §7.3 score; a funnel view), and amends §5, §6, §17, §19, §20; covers phases.md Phase 8 "Plans, limits and entitlements", "Module registry", "Feature flags", "Trials", "Specialty registry", "Leads and specialty demand", "Support sessions (impersonation)", "Announcements", "MFA for clinic Owners and Admins", "Passkeys for operators" and "Database row-level security". Builds on 027 (platform realm, admin/ console, platform audit, usage metering, provisionTenant). Pricing values are placeholders until decision D4. Every platform route behind the platform matrix and recorded in the platform audit log; two-tenant isolation tests for every tenant route touched; entitlement hiding tested in the clinic app; every string in English and Arabic.
```

### Next after 028 — production-observability

Source: `docs/production_logging_playbook_extracted.md` (extraction of "The Production Logging Playbook"); do NOT run
the playbook's generic AI prompt as written — 026 and 027 already built most of it. 028 is merged (2026-10-18): this is the next feature. Open owner decision: managed free tier vs self-hosted Loki (see `docs/todo-later.md`).

```
/speckit-specify Production observability — implements the "audit first, then close the gaps" version of docs/production_logging_playbook_extracted.md on top of 026's observability baseline (JSON winston logger, request_id from middleware/request-context, one access-log line per request, secret redaction, error tracking with a short reference, immutable audit logs in clinic and platform realms); amends MVP Spec §17 (operational logs vs audit logs), §22 (reliability criteria) and App. B (new environment variables); covers phases.md Phase 8b. User stories in build order: (1) a recorded gap audit of the current logging against the playbook's readiness checklist (structure, levels, coverage, safety, centralisation, operations), written to research.md, deciding what is NOT done because it already exists; (2) schema completion on the existing winston logger (no library switch): LOG_LEVEL from the environment (info in production, debug locally), service / env / version (git SHA) on every line, a stable dot-named event on business and security events, user_id and organization_id bound to the request context after authentication, X-Request-ID returned in the response and accepted from the proxy, unhandled exception and rejection handlers, an exception logged once at the boundary that handles it; (3) coverage: background jobs (audit, message, campaign, communication, patient-import, trials, usage) log start / success / failure / retry with duration, outbound calls (WhatsApp Graph, SMTP, S3, SMS gateway) log target, duration and outcome, security events (login success/failure, logout, MFA, 403, role change, support session, platform actions, rate-limit hits) logged as events; (4) safety: redaction list extended and tested (password, token, secret, authorization, cookie, set-cookie, card, CVV, national id, WhatsApp tokens, TOTP secrets, recovery codes, hand-off codes), no request or response body by default, user input only as structured fields, and NO patient health data or patient names in application logs (patient ids only) — a test fails on a logger call carrying a patient field; (5) centralised logging as a compose profile (deploy/compose.observability.yaml): Grafana Loki + Grafana + Grafana Alloy tailing container stdout with disk buffering, TLS or an internal network only, low-cardinality labels (service, env, level) and request_id / user_id kept as JSON fields, Grafana reachable only on the operator address allow-list, retention 30 days hot configurable; (6) day-one alerts as Grafana rules (error-rate spike over 5x baseline for 5 minutes, 5xx ratio over 2 %, failed-login burst per address, no logs from the API for 10 minutes, a failing dependency) with a documented notification channel the owner configures; a dashboard (request rate, error rate, p95 latency, top error types) and saved searches (by request_id, errors last hour, by organisation); (7) the acceptance test: pick a request id from a response header and find its full story in under 60 seconds, plus a script that triggers a fake error and proves it reaches the store with its request_id; docs/operations/logging.md (schema, variables, local run, search by request id, redaction list). Decision needed from the owner before the plan: managed free tier vs self-hosted Loki (the playbook's starter advice is either). Out of scope: OpenTelemetry tracing (optional later increment, trace_id field reserved), SIEM, switching logger library, shipping logs of clinic data to third parties. Do not log data of one clinic into another clinic's view: Grafana is operator-only. Every operator-facing string (alert text, runbook) in English; the clinic app is unchanged.
```

### Queued — dark-mode

Owner request 2026-10-17. Run after production-observability (or earlier if the owner wants it for the pilot).

```
/speckit-specify Dark mode across the system — implements the theming rules of docs/rules.md (design tokens only) for the clinic app (client/), the operator console (admin/) and the shared kit (packages/ui); covers phases.md Phase 8c: dark theme tokens, theme choice, scope rules and gallery. Token-based theming: a dark value for every existing @theme token (a data-theme attribute or prefers-color-scheme layer), no hex/rgb outside the tokens, contrast checked to WCAG AA for text, borders and states in both themes. The choice Light / Dark / System is a per-user preference stored through the existing preferences store (GET/PATCH /users/me/preferences, validated key, service-recorded audit) and, for the console, the platform administrator's own account setting; System follows prefers-color-scheme and reacts to its changes; the theme is applied before first paint (inline script reading a cached copy of the choice) so there is no flash of the wrong theme on load or after sign-in. Charts (BarChart, perio graph), the odontogram / dental chart, print and PDF reports and exported images stay light so clinical colour meaning and printouts do not change. RTL and Arabic are unaffected (logical utilities already used). tokens.test.ts and the design-system tests are updated to check both themes (every token has a dark value, no raw colours), and the component gallery (/dev/gallery) shows each component in both themes. Every new string en + ar. Out of scope: per-clinic branding or custom colours, a public-site theme (029). Acceptance: every page of the clinic app and the console is usable in dark mode with no unreadable text, the choice follows the user across browsers, and switching theme needs at most two clicks from the account menu.
```

### 029 — public-site-onboarding (two increments)

> **Notes from 028 (2026-10-17)**: every marketing e-mail to a lead carries a one-click unsubscribe link (the lead's
> consent withdrawal, recorded as a lead event); the public lead endpoints (`specialty-requests`, `demo-requests`,
> `signup`) must call `leadService.submit` (028) so duplicates, consent and attribution are handled in one place; the
> specialty list and plans the site shows come from `GET /specialties` / `GET /plans` data (status chips are honest).

```
/speckit-specify Public site, specialty journey and self-service onboarding — implements MVP Spec §26 part 2 (amendment v1.24: public endpoints GET /api/public/specialties, GET /api/public/plans, POST /api/public/specialty-requests, POST /api/public/demo-requests, POST /api/public/signup, POST /api/public/signup/verify, POST /api/public/invitations/accept, all rate-limited by address and contact, CAPTCHA-protected on writes, validated, never echoing submitted data; tenant provisioning through 027's provisionTenant; onboarding checklist; staff invitations by single-use link) and §6 (an invitation is accepted like rule 10's password reset and signs the user in); covers phases.md Phase 8 "Public API" and "Public site" (increment A) and Phase 9 "Self-service sign-up", "Onboarding checklist" and "Staff invitations" (increment B). Increment A: an Arabic-first bilingual static site in the landing/ workspace built with Astro and React islands (owner decision 2026-10-12; constitution 1.3.0) on the shared packages/ui tokens and the self-hosted Cairo font (Arabic at /, English at /en/, hreflang), with the specialty journey of LANDING_PAGE_SPEC §2–§6 — "Hi, Doc." welcome, explore by body (layered SVG anatomy, keyboard and touch accessible, reduced-motion and no-JS fallbacks) or browse all specialties, statuses read from the 028 registry snapshot at build time (available → personalised workspace and a guided screenshot tour; partial → included / not yet; beta, planned and requested → honest "not yet" with Request my specialty and design-partner options, real request counts only at ≥ 10), specialty and demo request forms with consent capture creating leads in the console, static indexable pages per available/partial/beta specialty, the classic sections (value propositions, feature blocks, security, pricing from public plans, FAQ, final CTA), legal pages, and privacy-first funnel analytics without personal data; deployed on its own address (apex / www) next to app. and admin. Increment B: sign-up with e-mail and/or SMS verification, the specialty pre-filled from the journey (only available or partial selectable), provisionTenant (organisation, main branch, owner, roles, catalogue, templates, services, trial status, specialties), an onboarding checklist linking the existing settings pages, invitations, and a target of a first appointment within 15 minutes of sign-up recorded in quickstart.md. Lighthouse ≥ 90 for performance, accessibility and SEO on mobile in both languages; no claim the product cannot back (LANDING §14: ZATCA, NPHIES, HIPAA, unbuilt specialties, mobile apps, Hijri calendar, hosting country); brand name decision D12 needed before increment A ships; every string in English and Arabic.
```

### 030 — subscription-billing

```
/speckit-specify Subscription billing for clinics — implements MVP Spec §25 part 3 (amendment v1.25: subscriptions, platform invoices and payments, plan changes with proration, trial conversion, renewals, grace periods and dunning; a PaymentGateway port with one KSA-capable driver chosen by the owner (decision D7) for mada, Visa, Mastercard and Apple Pay with tokenised renewals; bank-transfer invoices for yearly and enterprise plans recorded in the console; the operator's own B2B tax invoices issued as ZATCA Phase 2 e-invoices through an EInvoicingProvider port; VAT 15 %; SAR) and §18 (Subscription and platform-invoice state machines); covers phases.md Phase 9 "Subscription billing", "Payment gateway", "Dunning", "Operator e-invoices" and "Revenue metrics". A failed renewal retries on a schedule and notifies the tenant Owner; after the grace period the tenant becomes suspended (read-only, records readable and exportable, nothing deleted — 027's lifecycle); the Owner sees plan, usage against limits, invoices and payment method on a Subscription page in the clinic app; every gateway callback is signature-checked, idempotent and recorded; the console's Subscriptions & invoices and Revenue screens show MRR, ARR, net new MRR, churn, ARPA and trial conversion reconciled to invoices. Card data never touches our servers. Patient e-invoicing stays out of scope (decision D15). Every route guarded (tenant Owner or platform finance), audited, and every string in English and Arabic.
```

### 031 — tenant-data-lifecycle-domains

```
/speckit-specify Tenant data lifecycle and domains — implements MVP Spec §25 part 4 (amendment v1.26: whole-tenant export as JSON/CSV plus the files under the organisation's storage prefix, built by a background job and delivered to the Owner by a short-lived link; scheduled deletion after the contractual retention period (decision D10, legal review recorded in research.md) with Owner confirmation and platform-owner step-up; PDPL data-subject requests recorded; documented backups and quarterly restore drills) and §5 (organisation slug; tenant subdomains and verified custom domains with automatic TLS; CORS and mail links per tenant domain; the host never grants access — a session whose organisation differs from the host's is sent to the right host); covers phases.md Phase 10 "Tenant export", "Tenant deletion" and "Tenant domains". Medical-record retention decides what deletion removes and when; audit logs are kept for at least the retention period; every export and deletion is recorded in both audit logs; every string in English and Arabic.
```

### 032 — identity-memberships

```
/speckit-specify Identity and memberships — implements MVP Spec §6 amendment (v1.27: an identity signs in once; memberships link an identity to organisations with roles, primary branch and staff fields; an organisation chooser after sign-in when several memberships are active; switching organisation issues a new session; e-mail unique per identity, not per organisation) and §5 (users split into identities and memberships, membership ids reuse existing user ids so every foreign key keeps its target); covers phases.md Phase 10 "Identity memberships". Migration with a data step, a dry run on a production copy and a rollback plan; invitations attach a membership to an existing identity when the e-mail is known; support sessions, audit and sessions keyed by membership; MFA on the identity; isolation tests proving a membership in organisation A never yields data of organisation B; every string in English and Arabic.
```

### 033 — second-specialty (template)

```
/speckit-specify <Specialty> module — implements MVP Spec §27 <Specialty> (amendment v1.28, written with design-partner clinics) on the existing clinical seams (clinical-hooks, timeline / summary / alert / follow-up / planned-work sources, guided-visit step registry), with its own tables linked to patient and visit, a catalogue seed (findings, services) keyed by specialty, module keys and permission pairs in 028's registry, bilingual templates and PDFs, and a guided tour for the public site; covers phases.md Phase 11 "Specialty module" and "Design-partner beta". The specialty is chosen from 028's demand view (PRODUCT_VISION §7.3). Its registry status moves beta → available only when the acceptance criteria and the design partners' walk are complete; no core table gains specialty-specific columns; every string in English and Arabic.
```
