# Feature Backlog — Spec Kit features mapped from the MVP Specification

Each row is one `/speckit-specify` run. Work them **in order** — later features depend on the
schema, RBAC and test harness introduced by the earlier ones. Feature numbers are indicative; Spec Kit
assigns the next free `NNN` when the feature is created and the `git` extension names the branch to
match (`NNN-short-name`).

> **Numbering note (2026-09-21)**: `002-design-system-adoption` was inserted after feature 001 shipped, shifting every later feature by one. The frozen artifacts under `specs/001-foundation-hardening/` still use the old numbers (002 = rbac, 003 = audit, 004 = auth, 005 = rooms, 006 = appointments, 007 = patient-timeline, 012 = billing).
>
> **Numbering note (2026-09-27)**: the Clinic Step Audit (`docs/audits/2026-09-27-step-audit.md`) is implemented first as 013–015, shifting billing and everything after it by three (billing 013 → 016, communication 014 → 017, segmentation 015 → 018, reporting 016 → 019, pilot-readiness 017 → 020, periodontal 018 → 021). Artifacts under `specs/001`–`012` that say "013" for billing mean 016.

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
| 015 | workflow-power-tools — the larger audit step reductions | §5, §6, §7, §8, §10, §11, §16 (MVP v1.7) | Phase 6: UI/UX polish (partial) |
| 016 | services-billing-payments | §12, §18, §21 (Billing) | Phase 4: all items |
| 017 | communication-center | §13, §21 (Communication) | Phase 5: templates, manual send, history, WhatsApp, Bull jobs, reminders, notifications |
| 018 | segmentation-consent | §14 | Phase 5: Marketing consent, segmentation engine |
| 019 | reporting-dashboard | §15 | Phase 5: Daily dashboard, revenue / appointment / patient reports |

Phase 6 (polish, security audit, seeding, deployment, pilot) is run as ordinary tasks once 001–019 are
complete, or as a final `020-pilot-readiness` feature if it needs a spec.

**Post-MVP (owner decision 2026-09-23):** `021-periodontal-charting` — gum charting (6-site pocket depth,
gingival margin, bleeding, CAL, mobility, furcation, plaque, 2017 staging/grading). It needs its own MVP spec
amendment (new §10 subsection) **before** `/speckit-specify`, and is built after 019 (create it with
`-Number 21` so 020 stays free for pilot-readiness). Inspiration: `ZoliQua/React-Advanced-Odontogram` (MIT) —
ideas, vocabulary and side-view tooth artwork only; the package itself is not embedded (see the 010a/010b notes).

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

**Resume notes (saved 2026-09-27 — the owner paused the audit plan after 014; start here next time):**

- **State**: 013 (bug fixes, MVP v1.5) and 014 (workflow shortcuts, MVP v1.6) are merged into `master`. 015 is the last of the
  three audit features; nothing of it has been started (no branch, no spec). Its step items are listed under *015-workflow-power-tools*
  in the ownership summary of `docs/audits/2026-09-27-step-audit.md`: S003-3b, S005-3b, S006-1, S006-2, S006-3, S006-4b, S007-1b,
  S007-3, S007-6, S007-8, S008-2, S010-2b, S010-3, S011-2, S011-4, S012-8, S012-9, S012-12.
- **Cycle** (same as 013/014): `git checkout master && git pull`; `/speckit-specify` with the prompt above → `/speckit-clarify` →
  amend `docs/mvp-specification-v1.md` to **v1.7** *before* the plan (constitution I) → `/speckit-plan` → `/speckit-tasks` →
  `/speckit-analyze` → `/speckit-implement` → full suites + lint + build → migration rehearsal → quickstart walk (EN, AR) → docs →
  `git merge --no-ff` into `master` → push `master` and the branch.
- **MVP v1.7 amendment** (expected): §5 working-hours copy and apply-to-matching-ranges, multi-day holiday (optional *To* date, one row
  per day), copy holidays from another branch; §6 sign-in after a password reset (today the reset revokes every token and returns
  `null`), *Copy permissions from* when creating a role; §8 *Next available* slot, shaded unavailable calendar cells, drag a block to
  reschedule (reschedule stays cancel + linked create), `waitlist_id` on booking marks the entry booked in the same transaction;
  §7/§8 register a patient inside the booking dialog; §10 rule 9 extended to status (*Set status for selected teeth*), *Treat* on a
  condition opens a pre-filled procedure; §11 *Plan* on the single-tooth panel (extends FR-027), a signed acceptance uploads the consent
  form from the Accept dialog (§11 rule 3 / §16); §16 archive with an *Undo* toast, markers on teeth that have X-rays/photos.
- **Server work** (each new route in the §20 matrix replay, `tests/architecture/auth-matrix.test.ts` and the audit registry):
  holidays date-range create + copy-from-branch; working-hours copy days / apply to matching ranges in one transaction;
  `POST /auth/reset-password` returning a session; `GET /appointments/next-available`; `POST /appointments` accepting `waitlist_id`;
  `POST /dental-charts/:id/teeth/status/bulk` (all-or-nothing, one audit entry per tooth); a per-tooth image count for chart markers.
  Client: `Toast` gains an optional action button (for *Undo*); reuse 014's `SegmentedControl`, `Chip`, `FileTrigger`, preferences store.
- **Clarify questions to ask**: auto sign-in after a password reset (security trade-off); drag-to-reschedule limits (same day, same
  doctor or any cell); the *Undo* window for archiving; whether *Copy permissions from* copies scopes too.
- **Open follow-ups carried from 013/014** (see `docs/status-report.md` §4–§5): manual checks M22/M23 for the owner; the date-of-birth
  lower bound (a year such as 0006 is accepted).

### 016 — services-billing-payments

```
/speckit-specify Billing and payments — implements Spec §12 Module 8 (Service, ServiceCategory, Invoice, InvoiceItem, Payment entities; invoice status state machine; business rules 1–11 including sequential yearly invoice numbers, 15% VAT default, price snapshots and partial payments; all service, invoice, item and payment endpoints), the Invoice row of §18 and §21 Billing edge cases 1–6; covers phases.md Phase 4 (all items). Invoices can be generated from an encounter or a treatment plan; the patient profile shows total billed, paid and outstanding balance. Service create/update and the services admin UI include the optional `dental_kind` (§12 v1.2, added to the schema by 010b).
```

### 017 — communication-center

```
/speckit-specify Communication center — implements Spec §13 Module 9 (MessageTemplate, Message, Notification entities; placeholders; automated triggers table; business rules 1–9; all template, message and notification endpoints; Redis usage) and §21 Communication edge cases 1–4; covers phases.md Phase 5 "Message templates CRUD", "Message sending (manual)", "Patient communication history", "WhatsApp integration (basic)", "Background job processor (Bull)", "Automated appointment reminders" and "System notifications". Channels are pluggable providers configured by environment variables (WhatsApp Business API, SMS gateway, SMTP); every automated message checks MarketingConsent first and deduplicates by patient + template type + date.
```

### 018 — segmentation-consent

```
/speckit-specify Patient segmentation and marketing consent — implements Spec §14 Module 10 (MarketingConsent and SavedSegment entities; segmentation filter JSON schema and supported fields/operators; business rules 1–6; consent and segment endpoints including preview, export to CSV and bulk send); covers phases.md Phase 5 "Marketing consent management" and "Patient segmentation engine". Marketing campaigns may only target patients with marketing_opt_in = true.
```

### 019 — reporting-dashboard

```
/speckit-specify Reporting dashboard — implements Spec §15 Module 11 (daily dashboard metrics table; revenue, appointment and patient report tables; all /api/v1/reports endpoints; Redis caching strategy) and the Owner workflow from §1; covers phases.md Phase 5 "Daily dashboard", "Revenue reports", "Appointment reports" and "Patient reports". Respect the §20 rule that Doctors see summary-only reports and Accountants see financial reports only.
```
