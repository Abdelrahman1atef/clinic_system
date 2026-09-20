# Clinic Management System — Agent Context

Bilingual (Arabic/English) clinic management platform: single-branch dental clinic first, architected
to scale to multi-specialty clinics and hospitals. TypeScript monorepo — `server/` (Express + Prisma)
and `client/` (React + Vite). Development is **spec-driven** with GitHub Spec Kit.

## Read first, in this order

1. `docs/mvp-specification-v1.md` — **the authoritative product spec.** Everything you build must
   match it (entities, endpoints, state machines, business rules, permissions). Use the index below.
2. `.specify/memory/constitution.md` — the nine non-negotiable principles + the Constitution Check
   gates every plan must pass.
3. `docs/rules.md` — detailed coding standards (i18n, design system, API envelope, layering, git).
4. `phases.md` — what is done / what is next. Update it before and after every feature.
5. `specs/README.md` — the feature backlog mapping remaining work to `/speckit-specify` prompts.

### MVP spec index (`docs/mvp-specification-v1.md`)

| § | Topic | § | Topic |
|---|---|---|---|
| 1 | Vision & MVP definition | 13 | Module 9 — Communication Center |
| 2 | Tech stack & architecture decisions | 14 | Module 10 — Segmentation & Marketing Consent |
| 3 | High-level architecture, module layout | 15 | Module 11 — Reporting Dashboard |
| 4 | Domain model & ERD | 16 | Module 12 — Documents |
| 5 | Module 1 — Organization & Branch | 17 | Module 13 — Audit Log |
| 6 | Module 2 — Users, Roles, Permissions, Auth | 18 | Core workflows & state machines |
| 7 | Module 3 — Patient Management | 19 | Database design, indexes, migrations |
| 8 | Module 4 — Appointments & Waitlist | 20 | Permission matrix (role × resource × action) |
| 9 | Module 5 — Visit / Encounter | 21 | Edge cases & business rules |
| 10 | Module 6 — Dental (odontogram) | 22 | Acceptance criteria |
| 11 | Module 7 — Treatment Plans | 23 | Out of scope (post-MVP) |
| 12 | Module 8 — Billing & Payments | 24 | Phased execution plan |
| App. A | Naming conventions | App. B | Environment variables |

## Spec Kit workflow (Claude Code skills, invoked with a hyphen)

```
/speckit-specify <what> — implements Spec §N (Module M); covers phases.md: <items>
/speckit-clarify        (optional — recommended for clinical modules)
/speckit-plan           → plan.md, research.md, data-model.md, contracts/, quickstart.md
/speckit-tasks          → tasks.md
/speckit-analyze        (must pass before implementing)
/speckit-implement
```

- The `git` extension creates the `NNN-short-name` branch on `/speckit-specify`; the spec lives in
  `specs/NNN-short-name/`. Hotfixes use `bugfix/<slug>`.
- Every `/speckit-specify` prompt **must cite the spec section(s)** and the `phases.md` items.
- `/speckit-constitution` amends `.specify/memory/constitution.md` (semantic versioning).
- Helper scripts are PowerShell: `.specify/scripts/powershell/*.ps1`.

## Commands

```powershell
docker compose up -d                 # postgres:15 (5432) + redis:7 (6379)

cd server
npm run dev                          # nodemon src/server.ts → http://localhost:5000
npm run build && npm start           # tsc → dist/server.js
npm run prisma:generate              # regenerate Prisma client
npx prisma migrate dev --name <slug> # schema change (never `db push` — see constitution VI)
npx tsx scripts/seed.ts              # seed org/branch/super_admin (admin@clinic.com)

cd client
npm run dev                          # Vite dev server
npm run build                        # tsc -b && vite build
npm run lint                         # oxlint
```

Health check: `GET http://localhost:5000/health`. API base: `http://localhost:5000/api/v1`.

## Project structure (actual — the spec's `.js` names are realised as `.ts`)

```
server/src/
  app.ts, server.ts                  # Express app / entry (Prisma connect, Redis ping)
  config/{db,redis,i18n}.ts          # Prisma client, ioredis, i18next (locales in config/locales/{en,ar})
  middleware/{auth,role,audit,error}.middleware.ts
  modules/<m>/<m>.{routes,controller,service,repository,validator}.ts
                                     # existing: auth, organization, branch, role, user, patient
  shared/                            # cross-module helpers (currently empty — use it)
  utils/response.ts                  # successResponse / createdResponse / errorResponse
server/prisma/schema.prisma          # 10 models today; migrations/ to be introduced (feature 001)
server/scripts/{seed,test-api}.ts

client/src/
  main.tsx, App.tsx, i18n.ts         # ErrorBoundary → Router; axios Accept-Language + envelope unwrap
  components/ui/{Button,Input}.tsx   # the design system — extend here, never inline
  context/AuthContext.tsx            # token/user in localStorage, axios Authorization header
  layout/MainLayout.tsx              # sidebar/header, sets dir=rtl for Arabic
  pages/*.tsx                        # Login, Dashboard, PatientsList, AddPatient, PatientProfile, AdminUsers, AdminOrg
client/public/locales/{en,ar}/translation.json
```

## Conventions that are checked on every plan (see constitution for full text)

- DB `snake_case` plural tables; TS `camelCase`; files `kebab-case`; components `PascalCase`;
  enums `UPPER_SNAKE_CASE` (spec Appendix A).
- Every string → `t()` / `req.t()`; every `en` key has an `ar` twin.
- Every response → `utils/response.ts`; every write → validator; Prisma only in repositories.
- JWT on every non-auth route; RBAC per spec §20; audit every write.
- UUID PKs, `organization_id`/`branch_id` scoping, soft delete, timestamps, §19 indexes.
- Conventional Commits; small commits; backend + frontend for one behaviour in one feature.

## Known drift

The constitution's *Known drift* list records where current code violates the rules above
(`db push`, missing repository layer, RBAC/audit stubs, raw `res.json`, raw `<input>`, locale gaps,
misplaced dependencies). Do not extend these; feature `001-foundation-hardening` retires them.

<!-- SPECKIT START -->
For additional context about technologies to be used, project structure,
shell commands, and other important information, read the current plan
at specs/001-foundation-hardening/plan.md
<!-- SPECKIT END -->
