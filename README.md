# Clinic Management System

A bilingual (Arabic-first / English) clinic management platform for **dental clinics in Saudi Arabia and the Gulf**,
built to grow into a multi-tenant healthcare SaaS for multi-specialty clinics. TypeScript monorepo:

| Folder | What it is |
|---|---|
| `server/` | Express 5 + Prisma 5 + PostgreSQL 15 + Redis 7 / BullMQ API (`/api/v1`) |
| `client/` | React 19 + Vite + Tailwind 4 clinic app (design-system kit, i18next, RTL) |
| `admin/` | React 19 + Vite operator console (the super admin dashboard, `admin.<domain>`, feature 027) |
| `packages/ui` | `@clinic/ui` — the shared design-system kit used by `client/` and `admin/` |
| `e2e/` | Playwright critical path (MVP §22) against the built images |
| `deploy/` | Caddy, Docker Compose, backup job, deploy / rollback scripts |
| `specs/` | Spec Kit features `NNN-short-name/` (spec, plan, research, data model, contracts, tasks) |
| `docs/` | MVP specification, rules, status report, operations runbooks, audits, SaaS roadmap |

Development is **spec-driven** with GitHub Spec Kit: `/speckit-specify → clarify → plan → tasks → analyze → implement`.

## Read first

1. [`docs/mvp-specification-v1.md`](docs/mvp-specification-v1.md): the authoritative product spec (v1.22)
2. [`.specify/memory/constitution.md`](.specify/memory/constitution.md): the non-negotiable principles (1.3.1)
3. [`docs/rules.md`](docs/rules.md): coding standards (i18n, design system, API envelope, layering, git)
4. [`phases.md`](phases.md): phase checklist, what is done and what is next
5. [`docs/status-report.md`](docs/status-report.md): session hand-off, verification and pending owner walks
6. [`specs/README.md`](specs/README.md): feature backlog with ready-to-paste `/speckit-specify` prompts
7. [`CLAUDE.md`](CLAUDE.md): agent context (structure, commands, conventions)
8. [`docs/saas-docs/`](docs/saas-docs/): the SaaS roadmap (platform console, public site, subscriptions)

## Quick start

```powershell
docker compose up -d                 # postgres:15 (host port 5433) + redis:7 (6379)

npm ci                               # root workspaces: client, admin, packages/ui

cd server
npm ci
npm run prisma:deploy                # apply migrations
npm run seed                         # org, branch, permissions, roles, owner admin@clinic.com
npm run dev                          # http://localhost:5000  (health: /health, /health/ready)

cd ../client
npm run dev                          # Vite dev server, /api proxied to :5000

cd ../admin
npm run dev                          # operator console, http://localhost:5174 (/api proxied to :5000)
```

Tests: `npm test` in `server/` (Jest + Supertest on `clinic_system_test`) and `client/` (Vitest + RTL);
`npx playwright test` in `e2e/`. Lint `npm run lint`, types `npm run typecheck`. Production deployment:
[`docs/operations/deployment.md`](docs/operations/deployment.md).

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

Hotfixes merged on their own branches: `bugfix/tenant-isolation` (organisation-scoped branch overrides, numbering
unique per organisation, fonts tracked), `bugfix/no-charge-visits`, `bugfix/nested-modal-escape`.

## Phases

| Phase | Progress | Notes |
|---|---|---|
| 0 — Product & domain design | 8/10 | Schema and OpenAPI contract stay open as living items |
| 1 — Foundation | 22/22 | 001–006 |
| 2 — Patient & scheduling | 11/11 | 007, 008, 013, 021 |
| 3 — Clinical | complete | 009–012, 016–019, 021 |
| 4 — Finance | 12/12 | 022 |
| 5 — Communication & reports | 13/13 | 023–025 |
| 6 — Polish & pilot | 9/11 | Open: UI/UX polish (owner walks) and the real clinic pilot week |
| 7 — Multi-tenant core | 11/11 | 027 |
| 8 — Commercial controls and growth | 11/13 | 028 done; open: the public API and site (029-A) |
| 9 — Self-service and revenue | 0/8 | 029-B, 030 |
| 10 — Lifecycle and scale | 0/4 | 031, 032 |
| 11 — Second specialty | 0/3 | 033 |

## Planned: SaaS platform

The roadmap ([`docs/saas-docs/ROADMAP_AND_IMPLEMENTATION.md`](docs/saas-docs/ROADMAP_AND_IMPLEMENTATION.md)) turns the
product into a multi-tenant SaaS. Front-ends are separate apps sharing one design-system package: `client/` (clinic
app), `admin/` (platform console, Vite + React) and `landing/` (public site, Astro + React islands), all built on
`packages/ui`.

| # | Feature | Scope | Status |
|---|---|---|---|
| 027 | platform-core | Tenancy hardening, tenant lifecycle enforcement, per-tenant messaging channels, platform realm with MFA, read-only operator console, usage metering, support tools, `packages/ui` + `admin/` | Merged |
| 028 | platform-commerce-growth | Plans, limits, entitlements, feature flags, specialty registry, leads and demand, impersonation, announcements | Implemented (2026-10-17) |
| 029 | public-site-onboarding | A: Astro public site with the specialty journey and demand capture; B: self-service sign-up, onboarding, invitations | Proposed |
| 030 | subscription-billing | Subscriptions, KSA payment gateway, dunning, operator e-invoices | Proposed |
| 031 | tenant-data-lifecycle-domains | Whole-tenant export and deletion, subdomains, custom domains | Proposed |
| 032 | identity-memberships | One sign-in across several clinics | Proposed |
| 033 | second-specialty | First non-dental module, chosen from measured demand | Proposed |
