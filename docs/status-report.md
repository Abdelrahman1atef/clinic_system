# Status Report — Clinic Management System

> **Purpose**: the session hand-off document. It says what is built, how it was verified by the agent,
> and what the owner must still test by hand. Read it right after `phases.md` at the start of every
> session and **update it at the end of every feature** (same discipline as `phases.md`).
>
> **Last updated**: 2026-09-23 · **Branch policy**: features are built on `NNN-short-name` branches and
> merged straight into `master` (no pull requests — owner decision 2026-09-21).

## 0. Remaining backlog after 009 (prompts in `specs/README.md`)

| # | Feature | Spec §§ | Phase items |
|---|---|---|---|
| 010 | dental-chart | §10 | Phase 3: chart backend, odontogram UI, tooth conditions/procedures |
| 011 | treatment-plans | §11, §18, §21 | Phase 3: plans, phases, planned procedures, state machine, link to procedures |
| 012 | documents | §16 | Phase 3: upload/download/archive, timeline source |
| 013 | services-billing-payments | §12, §18, §21 | Phase 4: catalog (typed Service status — last drift item), invoices, payments, balances; fills `/patients/:id/balance` |
| 014 | communication-center | §13, §21 | Phase 5: templates, messages, channels, BullMQ reminder jobs, notifications; waitlist expiry job |
| 015 | segmentation-consent | §14 | Phase 5: consent, segments, export, bulk send |
| 016 | reporting-dashboard | §15 | Phase 5: dashboard metrics, revenue/appointment/patient reports, caching |
| 017 | pilot-readiness | §22, §24 Phase 6 | E2E critical path, security audit, demo seed, deployment config, docs |

Every feature follows the same cycle used so far: branch via `.specify/extensions/git/scripts/powershell/create-new-feature-branch.ps1`,
spec/plan/tasks in `specs/NNN-*/`, hand-written data-preserving migration (verify with `prisma migrate diff` against
`clinic_system_shadow` on port 5433), five-layer module(s), server tests (Jest, needs Postgres + Redis), client page(s) + tests,
docs polish, `--no-ff` merge into `master`, push.

---

## 1. How to run it

```powershell
docker compose up -d                      # postgres:15 on host port 5433 (other local projects own 5432), redis:7 on 6379
cd server; npm install; npm run prisma:deploy; npm run seed; npm run dev   # http://localhost:5000
cd client; npm install; npm run dev                                          # http://localhost:5173
```

- Login: `admin@clinic.com` / `password123` (seeded super admin).
- Component gallery (dev only): `http://localhost:5173/dev/gallery`.
- Tests: `cd server; npm test` (needs Postgres; uses `clinic_system_test`) · `cd client; npm test`.

## 2. Roadmap status (mirrors `phases.md`)

| Phase | Status | Done | Remaining |
|---|---|---|---|
| **0 Product & Domain Design** | 🟡 8/10 | Spec, domain model, permissions, workflows, rules, acceptance criteria; DB migrations for 13 tables (snake_case plural, typed enums) | DB schema for the remaining entities (arrives with each module); OpenAPI contract |
| **1 Foundation** | 🟢 22/22 | Monorepo, versioned migrations, Redis connection, Express + middleware, Org/Branch/User/Role CRUD (layered + validated), **RBAC per §20 with six system roles, role assignment and a Roles page (003)**, **immutable queued audit trail + admin Audit log page (004)**, **§6 sessions: refresh tokens, lockout, forgot/reset password (005)**, **rooms / working hours / holidays + branch rules (006)**, JWT login, error/validation framework, uniform API envelope, React scaffold, app shell, login page, admin org/users pages, i18n with en/ar parity, full design-system kit, error boundary, test harness, Spec Kit | — |
| **2 Patient & Scheduling** | 🟢 11/11 | Patient CRUD + search, registration page (duplicate warning, emergency contact, medical fields), profile page (alerts, financial card, quick actions, filterable timeline), sequence-safe per-organisation numbering, advanced search **(008)**, **appointments: booking rules, slots, conflicts, state machine, calendar day/week, check-in, waitlist, provider schedules (007)** | — |
| **3 Clinical** | 🟡 8/13 | **Encounter/diagnosis/procedure CRUD, clinical visit UI, follow-up scheduling (009)**, **Dental Chart backend, Dental Chart UI (Odontogram), Tooth conditions & procedures (010)** | Treatment plans, documents (011–012) |
| **4 Finance** | ⚪ 0/12 | — | Services, invoices, payments (013) |
| **5 Communication & Reports** | ⚪ 0/13 | — | Messaging, Bull jobs, consent, segmentation, dashboard/reports (014–016) |
| **6 Polish & Pilot** | ⚪ 0/10 | — | E2E, caching, security audit, deployment, pilot (017) |

Features shipped: **001 foundation-hardening** (89 tasks), **002 design-system-adoption** (67 tasks), **003 rbac-permissions** (32 tasks), **004 audit-log** (22 tasks), **005 auth-refresh-tokens** (16 tasks), **006 branch-rooms-hours-holidays** (16 tasks), **007 appointments** (15 tasks), **008 patient-timeline-duplicates** (10 tasks), **009 encounters** (37 tasks), **010 dental-chart** (49 tasks).
The backlog with ready-to-paste prompts is `specs/README.md`.

## 3. Verified by the agent (automated, all green on 2026-09-23)

| Area | How | Result |
|---|---|---|
| Server — auth, organization, branch, room, working-hours, holiday, appointment, waitlist, provider, user, role, patient, permission, audit, encounter, service, dental modules | Jest + Supertest against a real isolated `clinic_system_test` database (auto-created & migrated) + Redis DB 1 | 42 suites / 611 tests |
| **Dental chart (§10, 010)**: first encounter auto-creates an adult chart (32 present teeth) or a child chart (20 deciduous) under 12, walk-in race of ten concurrent encounters yields exactly one chart; manual init 201/409 with `dental_chart_id`; child↔adult switch adds the missing dentition and keeps history; tooth status/notes update and touch the chart; conditions: surface validation against tooth anatomy (I only on incisors/canines, O only on premolars/molars), duplicate surfaces collapsed, encounter link requires same patient + `in_progress`, every `CONDITION_TRANSITIONS` edge, `resolved_at` set/cleared on entering/leaving `treated`; procedures: tooth-linked writes reconcile a `tooth_procedures` row (material/shade/surfaces), deciduous teeth added on demand, moving/clearing the tooth number moves/soft-removes the row, `resolves_condition_ids` treats the listed conditions and requires `dental_chart:write`, a forced hook failure still returns 201 and self-heals on the next write; exactly one audit entry per chart creation on both the manual and hook paths; §20 matrix replayed for the 8 dental routes across all six roles | `tests/dental/*`, `tests/rbac/matrix.test.ts` | ✅ |
| **Encounters (§9)**: open a visit from a checked-in/in-progress appointment (moves it to `in_progress`) or as a walk-in; refuses a non-ready appointment, a duplicate active encounter (409 with `encounter_id`), a patient/appointment mismatch, an inactive patient; provider-only gate (403 `providers_only`) fires before any permission-shaped check; a doctor's own-scope read of a colleague's appointment/encounter 404s, the owner may act on any; diagnoses (CRUD + soft delete) and procedures (price snapshot from the service catalogue, live total, discount bound, tooth number/surface validation, cancel instead of delete) only write against an `in_progress` encounter; complete sets `end_time`, completes the appointment and `patients.last_visit_date` (warns instead of failing if the appointment was cancelled/no-show meanwhile); cancel/reopen (reopen is full-scope only); ten concurrent creations get ten distinct `ENC-` numbers; own-scope listing/pagination/filters; `GET /services` branch-scoped; the encounter timeline source and patient-cache invalidation | `tests/encounters/*` | ✅ |
| **Patient timeline, duplicates, numbering (§7)**: unified timeline aggregating appointments + audit entries newest-first, filterable by type; duplicate detection by phone + first/last name (case-insensitive, phone normalised, inactive included), non-blocking `possible_duplicates` on create; sequence-safe per-organisation patient numbering under concurrency, prefix configurable per organisation; advanced search filters (tags/gender/status/city/referral source/age range) with pagination; minor patients require an emergency contact; profile/search cache invalidated on patient and appointment writes | `tests/patients/timeline-duplicates.test.ts` | ✅ |
| **Appointments (§8)**: exact slot lists; APT numbering; end time from service/slot duration; refusals for past/closed/outside schedule/holiday (incl. recurring); provider double booking (409) with owner/admin override and 403 for others; room capacity; every valid/invalid transition; cancel reason + who; no-show counter and patient flag; reschedule linkage; optimistic locking; doctors see only their own; calendar day/week grouping; waitlist lifecycle + expiry; provider schedules validated against branch hours, self-edit allowed | `tests/appointments/*` | ✅ |
| **Branch settings (§5)**: rooms CRUD with unique codes and soft delete; working-hours overlap/order/break rules; holidays unique per date; every role reads, only Owner/Admin write; cross-tenant 404; single main branch (promote/demote rules); branch in use cannot be deactivated; DB unique branch code | `tests/modules/branch-settings.test.ts` | ✅ |
| **Sessions (§6)**: login returns a 15-min JWT + refresh token; refresh rotates and rejects reuse; logout single/all; deactivated user cannot refresh; 5 failures → 423 (en + ar message with minutes), success resets the counter, unknown emails stay 401; forgot-password mails a single-use 60-min link (memory outbox), reset changes the password, revokes every session and burns the token | `tests/auth/*` | ✅ |
| **Audit trail (§17)**: create/update/delete/login/logout/read entries with exact before/after diffs, no password fields, nothing on 4xx, asynchronous persistence through the BullMQ worker; endpoints filter/paginate/scope by organisation and are Owner/Admin only; `UPDATE`/`DELETE` on `audit_logs` refused by the DB trigger | `tests/audit/*` | ✅ |
| **Spec §20 matrix**: all six system roles × every guarded route answer exactly as the table says (108 cases); deactivated user → 401 on the next request; role/grant changes apply without re-login; owner rails (last owner, owner grants immutable, only owners grant owner); cross-tenant ids → 404 | `tests/rbac/*` | ✅ |
| Ten tables renamed to snake_case plural in place — dev DB row counts identical before/after (`1/1/1/1/0/0`), `prisma migrate diff` = no drift, seed provisioned 39 permissions × 6 roles, live boot + login returns `roles: [owner]` + 39 permissions | migration rehearsal on the dev DB + live probe on port 5055 | ✅ |
| Envelope on every response; 401 on every registered route without a token; localised validation errors (en + ar); 404 / JSON-parse / 500 handling; no stack leak in production | module suites + `auth-matrix`, `envelope`, `error` tests | ✅ |
| Layering (Prisma only in repositories), migration history present, `db push` removed, en/ar parity, `JWT_SECRET` mandatory, test-DB isolation guard | architecture / config tests | ✅ |
| Typed enums reject bad values at the DB; the conversion migration aborts on bad data and preserves rows | `enums.test` + full scratch-database rehearsal | ✅ |
| Baseline adopted on the dev DB with zero drift and zero data change | `prisma migrate diff` = "No difference detected"; row counts before/after | ✅ |
| Built server boots from a runtime-only install (`npm ci --omit=dev`) and answers `/health` + Arabic 401 | live probe of `dist/server.js` | ✅ |
| Client — kit, pages, shell, API client, locales | Vitest + React Testing Library (jsdom) | 37 files / 193 tests |
| **Dental chart UI (010)**: occlusal-view odontogram ported from react-odontogram (MIT) — anatomical crowns in four mirrored quadrants, deciduous inner ring on mixed charts and a compact arch for child charts; renders 32 (adult) / 20 (child) / 52 (mixed) teeth with Universal or FDI labels, per-surface colouring of active/monitoring conditions oriented along the arch (e.g. caries on M+O colours exactly those two regions), missing/implant/impacted styling, procedure markers and a legend; keyboard (Enter) selection, `dir="ltr"` regardless of app language; tooth panel status/notes edit, conditions table with a per-row status select for writers; *Initialise chart* empty state and a read-only notice gated by `dental_chart:write`; patient profile shows the section only for `dental_chart:read`, hides it entirely otherwise; the *Dental chart* modal on the encounter page loads the same section scoped to the encounter's patient. **Amendment (FR-024/FR-025)**: surfaces are picked on the tooth's own crown drawing (enlarged, B on top, L at the bottom, M toward the midline exactly as on the chart — right for quadrants 1/4, left for 2/3), click/Enter/Space toggles a zone, an explicit *Whole tooth* button (empty list), a live summary (Arabic list separator `،`), faint danger/warning tints for the tooth's other open conditions; used by *Add condition*, the procedure form (appears once a valid tooth number is entered; changing the tooth keeps only surfaces valid for the new tooth) and a new per-row *Edit* action that updates surfaces/severity/description (condition type locked). Walked live in Arabic on the dev DB: add M+O on tooth 14 → chart colours M and O; edit → D only, chart follows; tooth 3 shows M on the right; tint shows D on the next *Add*; procedure form 8 → M+I, switch to 14 drops I and keeps M | `test/components/dental/*` (incl. `SurfacePicker`, `ConditionDialog`), extended `test/pages/{PatientProfile,Encounter}.test.tsx` | ✅ |
| **Visits (encounters, 009)**: the clinical *Encounter* page (patient alert banner, notes with explicit save, diagnoses/procedures tables + dialogs, follow-up card with *Book follow-up*, action bar gated by permission/status, read-only once not `in_progress`); the *Visits* list (status/date filters, pagination); *Start visit* from the appointment dialog and *New encounter* on the patient profile both navigate to the created visit; procedure dialog pre-fills name/price from the service catalogue with a live total and inline field errors; timeline `encounter` items link to the visit; Arabic | page tests | ✅ |
| Patient profile: alerts (allergies/chronic/medications), repeat no-show warning, financial summary card, quick actions (book appointment preselects the patient in the Appointments booking dialog), filterable unified timeline; registration form: duplicate warning debounced on phone/first/last name (non-blocking), emergency contact, allergies/chronic/medications/tags; patients list: gender/status/tags filters + pagination over `POST /patients/search`; organisation prefix field | page tests | ✅ |
| Appointments page: day grid columns per provider with status blocks and no-show warning, week view + navigation, booking dialog (patient search → slot chips → submit), server conflict shown in dialog, check-in and cancel actions, doctor locked to own calendar, Arabic; Waitlist page (list, transitions, add, remove, errors, Arabic); provider schedule dialog (load/add/save, per-entry server error) | page tests | ✅ |
| Branch settings page: branches/rooms/hours/holidays render, room + holiday creation, hours dialog with inline overlap error, holiday delete confirm, branch switch + main flag edit, readers see no write controls, Arabic | page tests | ✅ |
| Silent refresh: one refresh for three concurrent 401s, all retried with the new token, failed refresh clears the session and fires `auth:session-expired`; sign-out calls the API; forgot/reset pages (mismatch, server errors, invalid link, Arabic, success notice on login) | `test/api/refresh.test.ts`, page tests | ✅ |
| Audit log page: list, filters → API params, pagination, expandable field diffs, empty state, Arabic | page tests | ✅ |
| Role picker + *Edit roles* dialog on Users, Roles page matrix (owner read-only, qualifier selects, save full grant list, create/delete custom role, Arabic), permission-aware sidebar, `RequirePermission` redirect, *Add patient* hidden for doctors | page/hook tests | ✅ |
| The four original page tests (Login, AddPatient, PatientsList, PatientProfile) unchanged by the redesign | `git diff` vs feature 001 = identical | ✅ |
| Token-only styling; gallery lists every component and renders in en + ar; no raw `<input>/<button>` outside the kit; no hard-coded English in pages | guard tests | ✅ |
| Modal (Escape, backdrop, focus), Toast (max 5, auto-dismiss), Pagination, Toggle, AdminUsers modal flow, AppShell active route + RTL flip | component / page tests | ✅ |
| Cairo: 4 same-origin `font/ttf` files, 2 preloads, no third-party font service; built CSS carries the tokens | `vite preview` + HTTP probes | ✅ |
| `VITE_API_URL` baked into the bundle, `localhost:5000` absent | custom-URL build | ✅ |

## 4. To be tested manually by the owner (no browser was available to the agent)

Open **http://localhost:5173**, sign in as `admin@clinic.com` / `password123`.

| # | Check | Where |
|---|---|---|
| M1 | Overall look: Cairo everywhere, blue primary, radii/shadows match the reference; sidebar ≈264 px, header ≈64 px | any screen, DevTools ruler |
| M2 | Switch to **العربية**: sidebar on the right, active bar on the inner edge, numbers/phones stay LTR, nothing clipped | header toggle |
| M3 | Every primitive in every variant, in both languages | `/dev/gallery` |
| M4 | Modal: Tab stays inside, Esc closes, backdrop click closes, focus returns to "Add user"; toasts stack bottom-end (right in EN, left in AR) | Gallery + Admin → Users |
| M5 | Real flows: register a patient (empty phone → inline error + banner), search, open profile; add a user with a weak password (inline error inside the modal) then a strong one (toast + table refresh); save organisation | Patients, Admin |
| M6 | Resize to ~1024 px: stats grid → 2 per row, patients table scrolls inside its card | Dashboard, Patients |
| M7 | Keyboard: Tab through a page — blue focus ring on every control | any screen |
| M8 | OS "reduce motion" on → reload: no ticket-print animation | Login |
| M9 | DevTools → Network, filter "font": exactly 4 files from localhost, none external; go offline → app still renders in the fallback font | Login |
| M17 | **Dental chart (010)** — walk through `specs/010-dental-chart/quickstart.md` scenarios 1–9: auto-creation on first visit (adult vs. child dentition), manual init + 409 conflict, tooth status + conditions from the patient profile and from the encounter's *Dental chart* modal (surface validation, encounter linking), a procedure on a tooth with material/shade and *Resolves conditions* (caries turns treated), moving/clearing the tooth number, a deciduous tooth on an adult chart, chart settings (notes, child→adult switch) and the Universal/FDI toggle (persists across reload), RBAC (assistant read-only, receptionist sees nothing), Arabic, and the audit log entries for `dental_chart`/`tooth_record`/`tooth_condition`/`tooth_procedure`; then scenarios 10–12 (surface picker in *Add condition* and the procedure form, *Edit* on a condition) in English too — the agent walked them in Arabic only | Patient profile, Encounter, Admin → Audit log |
| M16 | **Visits (009)** — check in an appointment, open it and click *Start visit* (moves to in-progress, opens the clinical page); record a chief complaint/notes and save; add a diagnosis and a procedure (pick a service — name/price pre-fill, edit quantity/discount and watch the total update, save); try completing with nothing recorded (400 inline), then complete it (appointment completes, patient's last visit updates); cancel a fresh visit with a reason; as the owner, reopen a completed visit (a doctor should not see that action); on the patient profile click *New encounter* for a walk-in visit and confirm the timeline shows it and links back; Arabic | Appointments, Patient profile, Visits |
| M15 | **Patient timeline & duplicates (008)** — Patients → *Add Patient*: type a phone + first/last name matching an existing patient, confirm the non-blocking duplicate warning with a link, register a minor without an emergency contact (400 inline errors); open a patient profile: allergy/chronic/medication alert banners, no-show warning after 3 no-shows, financial card placeholder, filter the timeline by type, *Book appointment* opens the booking dialog with the patient preselected; Patients list: filter by gender/status/tags, paginate; Admin → Organization: change the patient number prefix and register a new patient to see it applied; Arabic | Patients, Admin → Organization |
| M14 | **Appointments (007)** — set a provider schedule (Admin → Users → Schedule), open *Appointments*: book via the grid (click an empty cell or *Book appointment*), verify slot chips shrink after booking, try a double booking (409 banner; as owner tick override), confirm → check in → start → complete, cancel with reason, reschedule, no-show ×3 shows the patient warning, week view, group by room, Arabic (RTL grid); Waitlist add/contact/book/remove | Appointments, Waitlist |
| M13 | **Branch settings (006)** — Admin → Branch settings: add a room (duplicate code → error), add Sunday 09:00–13:00 then 12:00–17:00 (inline overlap error), add a holiday twice (409 banner), promote a second branch to main, try deleting the main branch; Arabic | Admin → Branch settings |
| M12 | **Sessions (005)** — `specs/005-auth-refresh-tokens/quickstart.md`: set `JWT_EXPIRES_IN=20s`, wait, navigate → silent refresh; sign out → old refresh token 401 via curl; 5 wrong passwords → locked banner (also with the right password); *Forgot password?* → link in the server log (no SMTP) → reset → login; Arabic | Login, sidebar |
| M11 | **Audit log (004)** — `specs/004-audit-log/quickstart.md`: edit a patient then open *Admin → Audit log* (row + *Details* diff), filter by action *Signed in*, receptionist sees no menu item and gets 403, `psql` UPDATE refused, stop Redis → change still recorded + warning in the server log, Arabic | Admin → Audit log |
| M10 | **RBAC (003)** — follow `specs/003-rbac-permissions/quickstart.md` §3: create a receptionist, edit roles to doctor, sign in as them (no Administration, no *Add patient*); untick *Patients → Create* on Receptionist and confirm a receptionist gets 403; owner matrix read-only; new/delete custom role; last-owner refusal; all of it in Arabic | Admin → Users / Roles |

## 5. Known limitations / follow-ups

- Cairo ships as TTF; converting to WOFF2 (needs `fonttools`) would cut ~60 % of the font payload.
- Redis runs the audit queue, refresh-token sessions, lockout counters and reset tokens, and (since 008) patient profile/search caching. The API refuses to start without Redis.
- Patient financial summary (`/patients/:id/balance`) ships as a `{ total_billed: 0, total_paid: 0, outstanding: 0 }` placeholder until billing (013).
- Without `SMTP_HOST`, password-reset emails are written to the server log (`warn`) instead of being sent.
- Grants are resolved from the database on every request (one indexed query); Redis caching of grants is deferred to Phase 6.
- Appointment edge case 5 (bulk reschedule when a provider is sick) remains deferred as a later UI convenience; edge case 6 (walk-in visit without an appointment) shipped with 009.
- Providers without a schedule are treated as available during branch hours (documented assumption); the `services` catalogue read via `GET /services` is minimal (name/duration/price/status) until billing (013) adds categories and write routes.
- Encounter `procedures.treatment_plan_id` / `planned_procedure_id` are plain UUID columns with no FK and no UI wiring yet — 011 (treatment-plans) adds the tables and links them.
- Treatment plans (011), X-ray/document tagging on teeth (012) and per-tooth invoicing (013) are not in this feature; `Procedure.treatment_plan_id`/`planned_procedure_id` remain plain UUID columns until 011.
- 010 tightened the 009 tooth-number range: deciduous is now the four FDI quadrants 51–55/61–65/71–75/81–85 (52 valid numbers) rather than the contiguous 51–85 block 009 originally accepted; `shared/teeth.ts` is now the single source of truth for numbering/anatomy, shared by the server and mirrored in `components/dental/teeth.ts` on the client.
- Deciduous teeth are stored by their FDI number (an integer) because their Universal labels are letters (A–T) that cannot be stored in the `tooth_number` integer column; the client/server both map the stored FDI number back to the Universal letter for display.
- The §20 qualifiers (own / summary / financial) are stored and exposed to controllers as `req.permission.scope`; the modules that own appointments, encounters, invoices, messages and reports (007+) apply them.
- Existing users created before 003 (other than the seeded admin) hold no role until an owner assigns one; `npm run seed` gives `admin@clinic.com` the owner role.

## 6. Feature log

| Date | Feature | Merged to master | Tests added |
|---|---|---|---|
| 2026-09-21 | 001 foundation-hardening | yes | server 15 suites / client 12 files |
| 2026-09-21 | 002 design-system-adoption | yes | client +12 files (24 total) |
| 2026-09-21 | 003 rbac-permissions | yes | server +5 suites (20 / 232 tests), client +2 files (26 / 110 tests) |
| 2026-09-21 | 004 audit-log | yes | server +3 suites (23 / 264 tests), client +1 file (27 / 116 tests) |
| 2026-09-22 | 005 auth-refresh-tokens | yes | server +3 suites (26 / 275 tests), client +2 files (29 / 126 tests) |
| 2026-09-22 | 006 branch-rooms-hours-holidays | yes | server +1 suite (27 / 319 tests), client +1 file (30 / 133 tests) |
| 2026-09-22 | 007 appointments | yes | server +3 suites (30 / 386 tests), client +2 files (32 / 148 tests) |
| 2026-09-22 | 008 patient-timeline-duplicates | yes | server +1 suite (31 / 396 tests), client +0 files, +4 tests (32 / 152 tests) |
| 2026-09-22 | 009 encounters | yes | server +5 suites (36 / 509 tests), client +2 files (34 / 165 tests) |
| 2026-09-23 | 010 dental-chart | yes | server +6 suites (42 / 611 tests), client +1 file (35 / 174 tests) |
| 2026-09-23 | 010 amendment: surface picker & condition edit | yes | client +2 files (37 / 193 tests); server unchanged |
