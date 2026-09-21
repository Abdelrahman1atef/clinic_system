# Status Report — Clinic Management System

> **Purpose**: the session hand-off document. It says what is built, how it was verified by the agent,
> and what the owner must still test by hand. Read it right after `phases.md` at the start of every
> session and **update it at the end of every feature** (same discipline as `phases.md`).
>
> **Last updated**: 2026-09-21 · **Branch policy**: features are built on `NNN-short-name` branches and
> merged straight into `master` (no pull requests — owner decision 2026-09-21).

## 1. How to run it

```powershell
docker compose up -d                      # postgres:15 on 5432, redis:7 on 6379
cd server; npm install; npm run prisma:deploy; npm run seed; npm run dev   # http://localhost:5000
cd client; npm install; npm run dev                                          # http://localhost:5173
```

- Login: `admin@clinic.com` / `password123` (seeded super admin).
- Component gallery (dev only): `http://localhost:5173/dev/gallery`.
- Tests: `cd server; npm test` (needs Postgres; uses `clinic_system_test`) · `cd client; npm test`.

## 2. Roadmap status (mirrors `phases.md`)

| Phase | Status | Done | Remaining |
|---|---|---|---|
| **0 Product & Domain Design** | 🟡 8/10 | Spec, domain model, permissions, workflows, rules, acceptance criteria; DB baseline migration + typed enums for existing modules | DB schema for the remaining entities (arrives with each module); OpenAPI contract |
| **1 Foundation** | 🟡 18/22 | Monorepo, versioned migrations, Redis connection, Express + middleware, Org/Branch/User/Role CRUD (layered + validated), JWT login, error/validation framework, uniform API envelope, React scaffold, app shell, login page, admin org/users pages, i18n with en/ar parity, full design-system kit, error boundary, test harness, Spec Kit | RBAC (003) · Audit log (004) · Auth refresh/logout/reset/lockout (005) · Rooms / Working hours / Holidays (006) · user↔role assignment (003) |
| **2 Patient & Scheduling** | 🔴 3/11 | Patient CRUD + search, registration page, profile page (basic) | Appointments (007); patient timeline, duplicates, sequence-safe numbering (008) |
| **3 Clinical** | ⚪ 0/13 | — | Encounters, dental chart, treatment plans, documents (009–012) |
| **4 Finance** | ⚪ 0/12 | — | Services, invoices, payments (013) |
| **5 Communication & Reports** | ⚪ 0/13 | — | Messaging, Bull jobs, consent, segmentation, dashboard/reports (014–016) |
| **6 Polish & Pilot** | ⚪ 0/10 | — | E2E, caching, security audit, deployment, pilot (017) |

Features shipped: **001 foundation-hardening** (89 tasks), **002 design-system-adoption** (67 tasks).
The backlog with ready-to-paste prompts is `specs/README.md`.

## 3. Verified by the agent (automated, all green on 2026-09-21)

| Area | How | Result |
|---|---|---|
| Server — auth, organization, branch, user, role, patient modules | Jest + Supertest against a real isolated `clinic_system_test` database (auto-created & migrated) | 15 suites / 97 tests |
| Envelope on every response; 401 on every registered route without a token; localised validation errors (en + ar); 404 / JSON-parse / 500 handling; no stack leak in production | module suites + `auth-matrix`, `envelope`, `error` tests | ✅ |
| Layering (Prisma only in repositories), migration history present, `db push` removed, en/ar parity, `JWT_SECRET` mandatory, test-DB isolation guard | architecture / config tests | ✅ |
| Typed enums reject bad values at the DB; the conversion migration aborts on bad data and preserves rows | `enums.test` + full scratch-database rehearsal | ✅ |
| Baseline adopted on the dev DB with zero drift and zero data change | `prisma migrate diff` = "No difference detected"; row counts before/after | ✅ |
| Built server boots from a runtime-only install (`npm ci --omit=dev`) and answers `/health` + Arabic 401 | live probe of `dist/server.js` | ✅ |
| Client — kit, pages, shell, API client, locales | Vitest + React Testing Library (jsdom) | 24 files / 95 tests |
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

## 5. Known limitations / follow-ups

- Cairo ships as TTF; converting to WOFF2 (needs `fonttools`) would cut ~60 % of the font payload.
- `patient_number` is generated from a row count (not sequence-safe) until feature 008.
- Table names are PascalCase singular (spec App. A wants snake_case plural) — rename scheduled with 003.
- Redis is connected but unused until 004/005/007.

## 6. Feature log

| Date | Feature | Merged to master | Tests added |
|---|---|---|---|
| 2026-09-21 | 001 foundation-hardening | yes | server 15 suites / client 12 files |
| 2026-09-21 | 002 design-system-adoption | yes | client +12 files (24 total) |
