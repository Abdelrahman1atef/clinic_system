# Status Report — Clinic Management System

> **Purpose**: the session hand-off document. It says what is built, how it was verified by the agent,
> and what the owner must still test by hand. Read it right after `phases.md` at the start of every
> session and **update it at the end of every feature** (same discipline as `phases.md`).
>
> **Last updated**: 2026-09-22 · **Branch policy**: features are built on `NNN-short-name` branches and
> merged straight into `master` (no pull requests — owner decision 2026-09-21).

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
| **2 Patient & Scheduling** | 🟡 10/11 | Patient CRUD + search, registration page, profile page (basic), **appointments: booking rules, slots, conflicts, state machine, calendar day/week, check-in, waitlist, provider schedules (007)** | patient timeline, duplicates, sequence-safe numbering (008) |
| **3 Clinical** | ⚪ 0/13 | — | Encounters, dental chart, treatment plans, documents (009–012) |
| **4 Finance** | ⚪ 0/12 | — | Services, invoices, payments (013) |
| **5 Communication & Reports** | ⚪ 0/13 | — | Messaging, Bull jobs, consent, segmentation, dashboard/reports (014–016) |
| **6 Polish & Pilot** | ⚪ 0/10 | — | E2E, caching, security audit, deployment, pilot (017) |

Features shipped: **001 foundation-hardening** (89 tasks), **002 design-system-adoption** (67 tasks), **003 rbac-permissions** (32 tasks), **004 audit-log** (22 tasks), **005 auth-refresh-tokens** (16 tasks), **006 branch-rooms-hours-holidays** (16 tasks), **007 appointments** (15 tasks).
The backlog with ready-to-paste prompts is `specs/README.md`.

## 3. Verified by the agent (automated, all green on 2026-09-21)

| Area | How | Result |
|---|---|---|
| Server — auth, organization, branch, room, working-hours, holiday, appointment, waitlist, provider, user, role, patient, permission, audit modules | Jest + Supertest against a real isolated `clinic_system_test` database (auto-created & migrated) + Redis DB 1 | 30 suites / 386 tests |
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
| Client — kit, pages, shell, API client, locales | Vitest + React Testing Library (jsdom) | 32 files / 148 tests |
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
| M14 | **Appointments (007)** — set a provider schedule (Admin → Users → Schedule), open *Appointments*: book via the grid (click an empty cell or *Book appointment*), verify slot chips shrink after booking, try a double booking (409 banner; as owner tick override), confirm → check in → start → complete, cancel with reason, reschedule, no-show ×3 shows the patient warning, week view, group by room, Arabic (RTL grid); Waitlist add/contact/book/remove | Appointments, Waitlist |
| M13 | **Branch settings (006)** — Admin → Branch settings: add a room (duplicate code → error), add Sunday 09:00–13:00 then 12:00–17:00 (inline overlap error), add a holiday twice (409 banner), promote a second branch to main, try deleting the main branch; Arabic | Admin → Branch settings |
| M12 | **Sessions (005)** — `specs/005-auth-refresh-tokens/quickstart.md`: set `JWT_EXPIRES_IN=20s`, wait, navigate → silent refresh; sign out → old refresh token 401 via curl; 5 wrong passwords → locked banner (also with the right password); *Forgot password?* → link in the server log (no SMTP) → reset → login; Arabic | Login, sidebar |
| M11 | **Audit log (004)** — `specs/004-audit-log/quickstart.md`: edit a patient then open *Admin → Audit log* (row + *Details* diff), filter by action *Signed in*, receptionist sees no menu item and gets 403, `psql` UPDATE refused, stop Redis → change still recorded + warning in the server log, Arabic | Admin → Audit log |
| M10 | **RBAC (003)** — follow `specs/003-rbac-permissions/quickstart.md` §3: create a receptionist, edit roles to doctor, sign in as them (no Administration, no *Add patient*); untick *Patients → Create* on Receptionist and confirm a receptionist gets 403; owner matrix read-only; new/delete custom role; last-owner refusal; all of it in Arabic | Admin → Users / Roles |

## 5. Known limitations / follow-ups

- Cairo ships as TTF; converting to WOFF2 (needs `fonttools`) would cut ~60 % of the font payload.
- `patient_number` is generated from a row count (not sequence-safe) until feature 008.
- Redis runs the audit queue, refresh-token sessions, lockout counters and reset tokens; caching (007+) comes next. The API refuses to start without Redis.
- Without `SMTP_HOST`, password-reset emails are written to the server log (`warn`) instead of being sent.
- Grants are resolved from the database on every request (one indexed query); Redis caching of grants is deferred to Phase 6.
- Appointment edge cases 5 (bulk reschedule when a provider is sick) and 6 (walk-in encounter without appointment) are deferred: 6 belongs to 009 encounters, 5 is a later UI convenience.
- Providers without a schedule are treated as available during branch hours (documented assumption); services for booking arrive with 013.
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
