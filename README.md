# Clinic Management System

A bilingual (Arabic-first / English) clinic management platform for **dental clinics in Saudi Arabia and the Gulf**,
built to grow into a multi-tenant healthcare SaaS for multi-specialty clinics. TypeScript monorepo:

| Folder | What it is |
|---|---|
| `server/` | Express 5 + Prisma 5 + PostgreSQL 15 + Redis 7 / BullMQ API (`/api/v1`) |
| `client/` | React 19 + Vite + Tailwind 4 clinic app (design-system kit, i18next, RTL) |
| `admin/` | React 19 + Vite operator console (the super admin dashboard, `admin.<domain>`, feature 027) |
| `landing/` | Astro + React islands public site (Arabic at `/`, English at `/en/`, features 031, 033, 036) |
| `packages/ui` | `@clinic/ui` — the shared design-system kit used by `client/`, `admin/` and `landing/` |
| `e2e/` | Playwright critical path (MVP §22) against the built images |
| `deploy/` | Caddy, Docker Compose, backup job, deploy / rollback scripts |
| `specs/` | Spec Kit features `NNN-short-name/` (spec, plan, research, data model, contracts, tasks) |
| `docs/` | MVP specification, rules, status report, operations runbooks, audits, SaaS roadmap |

Development is **spec-driven** with GitHub Spec Kit: `/speckit-specify → clarify → plan → tasks → analyze → implement`.

## Read first

1. [`docs/mvp-specification-v1.md`](docs/mvp-specification-v1.md): the authoritative product spec (v1.34)
2. [`.specify/memory/constitution.md`](.specify/memory/constitution.md): the non-negotiable principles (1.4.4)
3. [`AGENTS.md`](AGENTS.md): how an agent (Codex) works here — task lanes, local gate, codebase map, recipes
4. [`docs/rules.md`](docs/rules.md): coding standards (i18n, design system, API envelope, layering, git)
5. [`phases.md`](phases.md): phase checklist, what is done and what is next
6. [`docs/status-report.md`](docs/status-report.md): feature log and hand-offs; [`docs/todo-later.md`](docs/todo-later.md): the owner's open items
7. [`docs/user-stories-and-workflows.md`](docs/user-stories-and-workflows.md) (+ `.ar.md`): every user story, the walk script
8. [`specs/README.md`](specs/README.md): the feature backlog (001–038, all merged)
9. [`CLAUDE.md`](CLAUDE.md): Claude's context (structure, commands, conventions)

## Quick start

Step-by-step setup of every app (database roles, seed, demo clinic, console, public site):
[`docs/coworker-setup-guide.md`](docs/coworker-setup-guide.md). In short:

```powershell
docker compose up -d                 # postgres:15 (host port 5433) + redis:7 (6379)
npm ci                               # root workspaces: client, admin, landing, packages/ui
cd server; npm ci
npm run db:roles                     # clinic_app / clinic_bypass roles (row-level security, 028)
npm run prisma:deploy; npm run db:roles; npm run seed   # owner admin@clinic.com (development only)
npm run dev                          # API http://localhost:5000 — as clinic_app, never the database owner
cd ../client;  npm run dev           # clinic app http://localhost:5173
cd ../admin;   npm run dev           # operator console http://localhost:5174
cd ../landing; npm run dev           # public site http://localhost:4321
```

Tests run per folder on a test database of your own — see `AGENTS.md` (*Local gate*); `npx playwright test` in `e2e/`.
Production deployment: [`docs/operations/deployment.md`](docs/operations/deployment.md).

## Features

Every feature is merged into `master`. Each folder in `specs/` holds its spec, plan, data model, contracts,
quickstart (click counts) and tasks.

| # | Feature | MVP spec | phases.md | Spec |
|---|---|---|---|---|
| 001 | Foundation hardening: migrations, validators, layering, architecture tests | §2, §3, §19, App. A | Phase 0–1 | [specs/001](specs/001-foundation-hardening/) |
| 002 | Design-system adoption: token kit, Cairo font, RTL | §3, App. A | Phase 1 | [specs/002](specs/002-design-system-adoption/) |
| 003 | RBAC permissions: roles, grants, scopes, §20 matrix replay | §6, §20 | Phase 1 | [specs/003](specs/003-rbac-permissions/) |
| 004 | Audit log: immutable, field diffs, sensitive reads | §17, §19 | Phase 1 | [specs/004](specs/004-audit-log/) |
| 005 | Auth refresh tokens: Redis sessions, lockout, reset links | §6, App. B | Phase 1 | [specs/005](specs/005-auth-refresh-tokens/) |
| 006 | Branches, rooms, working hours, holidays | §5 | Phase 1 | [specs/006](specs/006-branch-rooms-hours-holidays/) |
| 007 | Appointments: state machine, calendar, slots, conflicts, waitlist | §8, §18, §21 | Phase 2 | [specs/007](specs/007-appointments/) |
| 008 | Patient timeline and duplicate detection | §7 | Phase 2 | [specs/008](specs/008-patient-timeline-duplicates/) |
| 009 | Encounters: visits, diagnoses, procedures, follow-up | §9, §18, §21 | Phase 3 | [specs/009](specs/009-encounters/) |
| 010 | Dental chart: odontogram, conditions, procedure kinds | §10, §12 (v1.1–1.2) | Phase 3 | [specs/010](specs/010-dental-chart/) |
| 011 | Treatment plans: phases, price lock, amendments | §11 (v1.3) | Phase 3 | [specs/011](specs/011-treatment-plans/) |
| 012 | Documents: uploads, teeth tags, private, archive | §16 (v1.4) | Phase 3 | [specs/012](specs/012-documents/) |
| 013 | Audit bug fixes: 50 step-audit bugs | §5–§11, §16–§20 (v1.5) | Phase 6 polish | [specs/013](specs/013-audit-bug-fixes/) |
| 014 | Workflow shortcuts and per-user preferences | §3, §5–§11 (v1.6) | Phase 6 polish | [specs/014](specs/014-workflow-shortcuts/) |
| 015 | Workflow power tools: drag reschedule, next available, bulk tools | §5–§11, §16 (v1.7) | Phase 6 polish | [specs/015](specs/015-workflow-power-tools/) |
| 016 | Advanced dental chart: side view with roots, *Pick on chart* | §10, §6 r9 (v1.9) | Phase 3 | [specs/016](specs/016-advanced-dental-chart/) |
| 017 | Clinical findings: ICD-10 K00–K14 bilingual catalogue | §9, §10 (v1.10) | Phase 3 | [specs/017](specs/017-clinical-findings/) |
| 018 | Guided visit: step bar, inline chart, summary | §9 (v1.11) | Phase 3 | [specs/018](specs/018-guided-visit/) |
| 019 | Periodontal charting: six-site grid, graph, compare | §10 (v1.12) | Phase 3 | [specs/019](specs/019-periodontal-charting/) |
| 020 | Front-desk intake (vitals, BMI) and follow-up list | §7–§9 (v1.15) | Phase 6 polish | [specs/020](specs/020-front-desk-intake/) |
| 021 | Clinical depth and patient hub: Today board, FHIR/CSV exchange, perio research | §5–§10, §16–§23 (v1.16) | Phase 2–3, 6 | [specs/021](specs/021-clinical-depth-patient-hub/) |
| 022 | Services, billing and payments: VAT, insurer split, credit notes, no-charge visits | §12 (v1.17) | Phase 4 | [specs/022](specs/022-services-billing-payments/) |
| 023 | Communication center: templates, automations, WhatsApp/SMS/e-mail, notifications | §13 (v1.18) | Phase 5 | [specs/023](specs/023-communication-center/) |
| 024 | Segmentation and marketing consent: segments, CSV export, campaigns | §14 (v1.19) | Phase 5 | [specs/024](specs/024-segmentation-consent/) |
| 025 | Reporting dashboard: revenue, appointments, patients, outstanding | §15 (v1.20) | Phase 5 | [specs/025](specs/025-reporting-dashboard/) |
| 026 | Pilot readiness: cookie sessions, security baseline, S3, backups, CI + E2E, patient import, help, demo clinic | §2, §3, §6, §7, §15–§22, §24 (v1.22) | Phase 6 | [specs/026](specs/026-pilot-readiness/) |
| 027 | Platform core: tenancy hardening, tenant lifecycle, per-clinic channels, platform realm, operator console (`admin/`), usage | §25 part 1 (v1.22) | Phase 7 | [specs/027](specs/027-platform-core/) |
| 028 | Platform commerce and growth: row-level security, plans, limits, entitlements, flags, trials, MFA, passkeys, support sessions, specialty registry, leads, announcements | §25 part 2, §26 part 1, §6 (v1.23) | Phase 8 | [specs/028](specs/028-platform-commerce-growth/) |
| 029 | Production observability: structured logs, event catalogue, Loki / Grafana stack, alerts, logging drill | §3, §17, §22 (v1.24) | Phase 8b | [specs/029](specs/029-production-observability/) |
| 030 | Dark mode: themes for the clinic app, console and kit | §3, §6, §25 (v1.25) | Phase 8c | [specs/030](specs/030-dark-mode/) |
| 031 | Public site and self-service onboarding: Astro site, sign-up → trial clinic, invitations, onboarding checklist | §26, §6 (v1.26) | Phase 9 | [specs/031](specs/031-public-site-onboarding/) |
| 032 | Subscription billing: plans, gateway port, dunning, operator e-invoices, revenue | §25 part 3 (v1.27) | Phase 9 | [specs/032](specs/032-subscription-billing/) |
| 033 | Landing experience: body explorer, workspace scenes, real tour screenshots | §26 (v1.28) | Phase 9 | [specs/033](specs/033-landing-experience/) |
| 034 | Tenant data lifecycle and domains: whole-clinic export and deletion, data requests, addresses, custom domains | §25 part 4, §6 (v1.30) | Phase 10 | [specs/034](specs/034-tenant-lifecycle-domains/) |
| 035 | Identity and memberships: one sign-in across several clinics | §6 (v1.31) | Phase 10 | [specs/035](specs/035-identity-memberships/) |
| 036 | Landing body figure: layered anatomy with Skin / Skeleton / Organs | §26 (v1.32) | Phase 9 | [specs/036](specs/036-landing-body-figure/) |
| 037 | Reception decisions: check-in invoice, discount grant, ID type with insurance, doctors' own invoices | §7–§9, §12, §15, §20 (v1.33) | Phase 6 | [specs/037](specs/037-reception-decisions/) |
| 038 | Dermatology module — the second specialty, in beta | §27 (v1.34) | Phase 11 | [specs/038](specs/038-dermatology-module/) |

Hotfixes merged on their own branches: `bugfix/tenant-isolation` (organisation-scoped branch overrides, numbering
unique per organisation, fonts tracked), `bugfix/no-charge-visits`, `bugfix/nested-modal-escape`, the 2026-10-19
project audit, `bugfix/review-034-walk`, `bugfix/reception-notes`.

## Phases

| Phase | Progress | Notes |
|---|---|---|
| 0 — Product & domain design | 8/10 | Schema and OpenAPI contract stay open as living items |
| 1 — Foundation | 22/22 | 001–006 |
| 2 — Patient & scheduling | 11/11 | 007, 008, 013, 021 |
| 3 — Clinical | complete | 009–012, 016–019, 021 |
| 4 — Finance | 12/12 | 022 |
| 5 — Communication & reports | 13/13 | 023–025 |
| 6 — Polish & pilot | 10/12 | Open: UI/UX polish (owner walks) and the real clinic pilot week |
| 7 — Multi-tenant core | 11/11 | 027 |
| 8 — Commercial controls and growth | 13/13 | 028 (+ 8b observability 029, 8c dark mode 030) |
| 9 — Self-service and revenue | 10/10 | 031, 032, 033, 036 |
| 10 — Lifecycle and scale | 4/4 | 034, 035 |
| 11 — Second specialty | 2/9 | 038 in beta; open: the design-partner beta and the *Later* items (owner decisions) |

What is left is the owner's: decisions and walks in [`docs/todo-later.md`](docs/todo-later.md), the production
go-live in [`docs/operations/go-live-checklist.md`](docs/operations/go-live-checklist.md), and the commands only the
owner may run in [`docs/owner-actions.md`](docs/owner-actions.md).
