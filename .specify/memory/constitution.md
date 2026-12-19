# Clinic Management System Constitution

The non-negotiable principles that govern every feature of the Clinic Management System —
a bilingual (Arabic/English) clinic platform that starts as a single-branch dental clinic and
is architected to scale to multi-specialty clinics, hospitals and healthcare networks.

The following documents sit under this constitution and are referenced throughout:

| Document | Role |
|---|---|
| `docs/mvp-specification-v1.md` | **Authoritative product specification** (modules §5–§17, workflows §18, data §19, permissions §20, edge cases §21, acceptance §22, roadmap §24; *1.3.0*: platform administration §25, public site and growth §26) |
| `docs/rules.md` | Detailed coding standards and conventions |
| `docs/engineering-rules.md` | Mandatory owner engineering workflow, evidence, PR and approval rules (1.5.0) |
| `phases.md` | Roadmap checklist — the single record of what is done and what is next (*1.3.0*: Phases 0–6 the MVP, Phases 7–11 the SaaS platform) |
| `docs/saas-docs/` | *1.3.0*: the SaaS roadmap, architecture and decision register — **below** the MVP spec: it guides what to specify next but authorises nothing until the MVP spec is amended |

## Core Principles

### I. The MVP Specification Is the Source of Truth

`docs/mvp-specification-v1.md` governs **what** the system does: entities and fields, API
endpoints, state machines, business rules, edge cases and the permission matrix.

- Every feature spec (`specs/NNN-*/spec.md`) MUST name the spec section(s) it implements
  (e.g. "Implements Spec §8 Module 4 — Appointment Management; state machine §18; edge cases §21")
  and MUST NOT contradict them.
- Entity names, field names, enum values, endpoint paths and status transitions MUST match the
  spec unless the spec is amended first.
- Any deviation MUST be made by amending the MVP spec (bump its *Document Version* and note the
  change) **before** the feature plan is written. Amendments are documentation commits, reviewed
  like code.
- Where the spec is silent, features MUST follow the spec's Naming Conventions (Appendix A) and
  its architectural intent (§2 Key Architecture Decisions, §23 "Architecture Must Not Block").

*Rationale: the spec was written to keep a 14–18 week MVP coherent across 13 modules; silent
drift between spec and code is the fastest way to lose that coherence.*

### II. Roadmap Discipline

`phases.md` is the only progress record.

- Before starting a feature, its `phases.md` items MUST be identified and the feature spec MUST
  list them.
- After finishing, those items MUST be ticked — honestly. Partial work keeps an unticked box with
  a ⚠ note describing what is missing (the existing convention in the file).
- No phase MAY be started without updating `phases.md` (`docs/rules.md` §1).

### III. Bilingual by Default (i18n)

The product is Arabic-first with full English support (`docs/rules.md` §2).

- Every user-visible string in the client MUST go through `t()` from `react-i18next`; no
  hardcoded text in any component.
- Every message returned by the API (errors, success, validation) MUST be a translation key
  resolved through `req.t()` according to the `Accept-Language` header.
- Every key added to `client/public/locales/en/translation.json` or
  `server/src/config/locales/en/translation.json` MUST be added to the matching `ar` file in the
  same commit.
- Entities that carry human-readable names MUST have `_ar` counterparts as defined in the spec
  (`name_ar`, `first_name_ar`, …).
- Layout MUST respect `dir="rtl"` when the active language is Arabic.

### IV. Design System Only

UI consistency is enforced through shared primitives (`docs/rules.md` §3).

- Form inputs MUST use `<Input>` and buttons MUST use `<Button>` from the kit — *1.3.1*: `packages/ui`
  (`@clinic/ui`), re-exported in the clinic app at `client/src/components/ui/`. Raw `<input>`, `<select>`, `<textarea>` or `<button>` tags are
  forbidden in page and layout components.
- A missing primitive (Modal, Select, Table, Badge, Card, DatePicker, …) MUST be added to the kit
  (`packages/ui`) first, then consumed — never inlined in a page.
- Styling MUST use Tailwind CSS utility classes; no ad-hoc CSS files per page.
- *1.4.3*: colours come only from the design tokens, and every colour token MUST have a dark value (MVP §3
  *Theming Amendment*, feature 030) or be marked *same in both themes* because it is used only inside a light island
  (clinical charts, print). A screen never carries its own dark-mode styling; the token tests check both themes.

### V. One API Envelope

Every HTTP response uses the standard wrapper (`docs/rules.md` §4).

- Controllers and middleware MUST respond only via `successResponse`, `createdResponse` and
  `errorResponse` from `server/src/utils/response.ts`. Raw `res.json()` / `res.send()` is
  forbidden, including in validators, auth/RBAC middleware and error handlers.
- The envelope shape `{ status, message, data | error }` is a contract with the client's Axios
  interceptor; changing it requires updating both sides in the same feature.
- REST conventions from the spec apply: `/api/v1/...`, kebab-case plural resources, correct
  HTTP status codes.

### VI. Layered Backend

The server follows a strict Controller → Service → Repository layering (`docs/rules.md` §5).

- **Routes** wire middleware and delegate to controllers. **Controllers** parse the request and
  shape the response — no business logic. **Services** hold business rules and workflows.
  **Repositories** are the only layer that calls Prisma.
- Every module lives in `server/src/modules/<module>/` as
  `<module>.routes.ts`, `.controller.ts`, `.service.ts`, `.repository.ts`, `.validator.ts`
  (plus `.constants.ts` / `.types.ts` when the module defines enums or shared types).
- Every write endpoint MUST have a validator that runs before the controller.
- Cross-module code MUST live in `server/src/shared/`; duplication across modules is a defect.
- Schema changes MUST ship as versioned Prisma migrations created with `prisma migrate dev`.
  `prisma db push` is forbidden outside a throw-away local experiment.
- Enumerations from the spec MUST be modelled as Prisma `enum`s (or module constants validated at
  the boundary) — never as free-text strings with a comment.

### VII. Secure by Default

Patient data is sensitive; security is not a later phase (`docs/rules.md` §8; spec §6, §17, §20).

- Every route except `POST /api/v1/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/forgot-password`,
  `/auth/reset-password`, `GET /health` and `GET /health/ready` MUST require a valid JWT. `refresh` and
  `logout` are authenticated by the session cookie instead and MUST refuse cross-site requests (MVP
  v1.21, §6 rule 14). Provider callbacks under
  `/api/v1/webhooks/*` (MVP v1.18, §13 rule 22) are the one other exception: each MUST verify the
  provider's signature (or verification token) with a secret from the environment before reading
  the payload, and MUST refuse the request otherwise.
- Public authentication routes MUST be rate-limited per client address (MVP v1.21, §6 rule 17); the
  client address MUST come only from the configured trusted proxy.
- The API MUST allow cross-origin reads only from configured origins and MUST send security headers
  on every response (MVP v1.21, §3 O6). Logs MUST NOT contain passwords, tokens, cookies, request
  bodies, national ids, phone numbers, e-mail addresses or clinical text (§3 O4).
- Authorisation MUST be enforced by RBAC middleware implementing the spec §20 permission matrix,
  including the "(a) own records only" and "(b) limited view" qualifiers.
- Every write operation (POST/PUT/PATCH/DELETE), login/logout and sensitive reads MUST produce an
  audit log entry per spec §17; password fields MUST never appear in audit `changes`.
- Secrets MUST come from environment variables or mounted secret files; no fallback secrets in code.
  *1.3.0*: the envelope-encryption master key MUST come from a mounted secret file in production.
- *1.3.0* — **Two realms.** Platform administrators (MVP v1.22 §25) are outside every organisation and
  have their own signing secret, token audience `platform`, host-only cookie on the console's address
  and session store. Every `/api/v1/platform/*` route MUST run, in order: allowed-address check →
  platform token → platform permission matrix → validator → controller → platform audit — *1.3.1*: except
  the sign-in routes (login, factor set-up / confirm / verify, refresh, logout, accept-invite), which run
  allowed-address check → per-address limit → validator → controller → platform audit and are
  authenticated by their short-lived challenge token, invitation token or the platform session cookie. A clinic
  token MUST be refused on platform routes and a platform token on clinic routes. Platform sign-in
  MUST require a mandatory authenticator-app code (each code accepted once), recovery codes stored
  hashed, a shared attempt limit, step-up for destructive and security actions and a 15-minute idle
  timeout. The allowed-address list MUST be checked by the proxy **and** the API and is required in
  production. Platform screens and answers MUST NOT contain patient data, and every platform request
  (reads included) MUST be written to the immutable platform audit log.
- *1.3.0* — Feature 030 (*1.4.2*: was numbered 029) adds public routes under `/api/public/*` and invitation acceptance; each MUST
  be rate-limited per client address and per contact, CAPTCHA-protected on writes, validated, and
  MUST never echo submitted data.
- *1.4.0* — **Second factor for privileged clinic staff.** Users holding the Owner or Admin role MUST sign in with a
  second factor on every plan (MVP v1.23 §6 rule 22); no route, reset link or development shortcut outside development
  builds MAY open a session without it. *1.4.1*: the second sign-in step `POST /auth/factor/verify`, `/auth/factor/setup`
  and `/auth/factor/confirm` run without a JWT, authenticated by the single-use challenge token of the first step, and
  are rate-limited like sign-in; `POST /auth/support-session` runs without a JWT, authenticated by the single-use
  hand-off code, accepted only from an allowed platform address and rate-limited per address.
- *1.4.0* — **Support sessions.** A platform administrator acts in the clinic app only through a support session (MVP
  v1.23 §25 rules P45–P52): time-boxed (≤ 60 minutes, no refresh), checked against its record on every request,
  governed by the clinic's *Support access* setting, a full session only with an Owner's approval, never able to change
  passwords, users, roles, second factors or channels, export or run campaigns, and every request — reads included —
  recorded in both audit logs.
- Passwords MUST be hashed with bcrypt; tokens follow the spec's 15-minute access / 7-day refresh
  model with refresh tokens stored in Redis — *1.2.0*: only as hashes, delivered to the browser only
  in an `HttpOnly` cookie and never written to page storage (MVP v1.21, §6 rules 14–16).
- Production deployments MUST NOT contain default credentials; development seeds and data generators
  MUST refuse production deployments (MVP v1.21, §6 rule 19).

### VIII. Multi-Tenant-Ready Data Model

Every table is built for the network-scale future described in spec §1 and §19.

- UUID primary keys; `created_at` / `updated_at` on every table; soft deletes via status or
  `deleted_at` — medical records are never hard-deleted.
- Root entities carry `organization_id`; operational entities carry `branch_id`. Queries MUST be
  scoped to the caller's organisation/branch.
- Prices and other snapshot values (procedure `unit_price`, invoice items) MUST be copied at the
  time of the event, never joined live from the catalogue.
- Indexes listed in spec §19 MUST be created in the migration that introduces the table.
- *1.3.0* — **Isolation by construction.** Every repository function that reads or writes clinic data
  MUST take `organization_id` as a required argument (an architecture test fails on an optional one);
  every client-supplied id MUST be resolved together with the caller's organisation before use, in
  reads and writes, and a foreign id MUST answer 404 without revealing it exists; background jobs MUST
  iterate organisations explicitly; cache keys MUST start with the organisation (1.2.0). No
  organisation context MAY outlive one transaction on a pooled connection (prerequisite for the
  row-level security of feature 028).
- *1.3.0* — **Tenant lifecycle.** An organisation's status (*trialing, active, past_due, suspended,
  cancelled*) and plan are platform-owned and MUST be enforced at sign-in, refresh, every request and
  every job (MVP v1.22 §25 rule P11).
- *1.3.0* — Per-tenant secrets (channel credentials, business tokens, second-factor secrets) MUST use
  envelope encryption with the organisation (or administrator), channel and field bound to the
  ciphertext, and MUST never be returned by any answer, log or export.
- *1.4.0* — **Row-level security.** Every table carrying clinic data MUST carry `organization_id` and MUST have
  database row-level rules (enabled and forced) keyed on the transaction-local `app.organization_id`, failing closed
  when it is empty (MVP v1.23 §25 rules P57–P60); global tables MUST be on the explicit exempt list. The application
  MUST connect as a role that cannot bypass the rules; migrations use the owner role; cross-organisation work MUST go
  through the one audited bypass helper. Application-level organisation filters stay (defence in depth).
- *1.4.0* — **Entitlements.** Every permission resource MUST belong to a module of the registry; effective
  permissions are role grants ∩ entitled modules, enforced on the server and reflected in the client through the login
  payload; turning a module off MUST never delete or hide existing clinical records from reading (MVP v1.23 §25 rules
  P31–P33).

### IX. Test What the Spec Promises

- Each feature MUST map its acceptance criteria (spec §22 and the feature's own success criteria)
  to automated tests; a feature without tests is not done.
- Every state machine (appointment, encounter, treatment plan, invoice, message, waitlist — spec
  §18) MUST have unit tests covering every valid transition and rejecting every invalid one.
- Server tests use Jest + Supertest against a test database; client tests use Vitest + React
  Testing Library. The first feature that needs a harness MUST set it up for the whole workspace.
- Business rules in spec §21 (edge cases) MUST each have at least one test.
- *1.3.0*: every clinic route a feature touches MUST have a two-organisation isolation test; the
  platform permission matrix (§25) MUST be replayed by tests like the §20 matrix; realm separation
  (clinic token on platform routes and the reverse) and each organisation status MUST be tested.
- *1.4.0*: row-level contract tests MUST connect as the application role; every module's entitlement MUST be tested on
  the server (route refused, records still readable) and in the clinic app (menus, tabs and routes hidden); support
  session restrictions MUST be tested per refused action.

## Technology Constraints

The stack is fixed by spec §2 as realised in this repository (TypeScript, not the spec's
illustrative `.js` file names):

| Layer | Standing choice | Notes |
|---|---|---|
| Server | Node.js, Express 5, TypeScript 5.9 (`commonjs`, `tsc` → `dist/`) | Entry `server/src/server.ts`, app `server/src/app.ts` |
| Database | PostgreSQL 16 via Prisma 5 (`prisma` CLI is a runtime dependency: production runs `migrate deploy` and `postinstall` generates the client) | `server/prisma/schema.prisma`; migrations in `server/prisma/migrations/` (*1.5.1*: 16, the version the harness, CI and the clinic installation run) |
| Cache / queue | Redis 7 via `ioredis`; BullMQ for background jobs | BullMQ is introduced by the first feature that needs a queue (audit log or communication) |
| Validation | `express-validator` | Project decision; spec §2 lists Joi/Zod as alternatives — switching requires a spec amendment |
| Auth | `jsonwebtoken` + `bcryptjs` | |
| i18n | `i18next` + `i18next-fs-backend` + `i18next-http-middleware` (server); `react-i18next` + `i18next-http-backend` (client) | Locales: `server/src/config/locales/`, `client/public/locales/` |
| Client | React 19, React Router 7, Vite 8, Tailwind CSS 4, TypeScript 6, `axios`, `lucide-react` | Lint with `oxlint` |
| Logging | Winston — *1.2.0*: structured JSON with a request reference and redaction (MVP v1.21 §3 O3–O4) | |
| API docs | OpenAPI 3.0 via Swagger | Introduced by the first feature that adds a new public module |
| Testing | Jest 30 + ts-jest + Supertest (server, `clinic_system_test` DB), Vitest + RTL + jsdom (client); *1.2.0*: Playwright end-to-end journey in `e2e/` (tooling only) | Installed by 001; `npm test` in each workspace |
| Runtime | Node.js 24, pinned by `.nvmrc` and `engines` in both workspaces (*1.2.0*) | Images, CI and local tooling use the same version |
| Local infra | `docker-compose.yml` (postgres:16-alpine, redis:7-alpine) | *1.5.1*: 16-alpine, the same major as every CI service container |
| Deployment | *1.2.0*: container images (API; web application served by the Caddy reverse proxy) and a single-server Compose topology in `deploy/` (MVP v1.21 §3 O1) | Provider-agnostic; managed database/Redis/storage optional |
| File storage | `FileStorage` port: local disk or S3-compatible bucket (*1.2.0*, MVP v1.21 §16 rule 16) | Files only through authorised endpoints |
| CI | *1.2.0*: GitHub Actions (`.github/workflows/`) — the checks of MVP v1.21 §3 O10 | `master` receives only green commits (*1.4.2*: local O10 checks, recorded, while CI is disabled by the owner) |
| Workspaces | *1.3.0*: root npm workspaces `["client", "admin", "landing", "packages/*"]` with one root lockfile; `server/` and `e2e/` stay standalone with their own lockfiles | Web images build from the repository root |
| Shared UI | *1.3.0*: `packages/ui` — the design-system kit (`components/ui`), design tokens, base styles and the self-hosted Cairo font, shipped as ESM TypeScript source; React is a **peer** dependency and CI checks a single React copy | Principle IV applies to it; `client/`, `admin/`, `landing/` consume it |
| Operator console | *1.3.0*: `admin/` — Vite + React (the `client/` stack), its own address `admin.<domain>` (MVP v1.22 §25) | Same kit, i18n, API envelope and one axios instance as `client/` |
| Public site | *1.3.0*: `landing/` — Astro with React islands, static-first, Arabic at `/`, English at `/en/` (feature 031; *1.4.2*: was 029; *1.4.3*: was 030) | Same tokens and font through `packages/ui` |
| Front-end checks | *1.3.0*: the design-token, raw-tag, i18n-parity and axios-only-in-`api/client` architecture checks run on **every** front-end workspace | |
| Web hosting | *1.3.0*: one Caddy reverse proxy serving three hosts from one web image — `app.` (clinic app), `admin.` (console, allowed addresses, only `/api/v1/platform/*` proxied), apex/`www` (public site, only `/api/public/*` proxied); host-only cookies per host | Refines the 1.2.0 deployment row |

Adding a runtime dependency MUST be justified in the feature plan's *Complexity Tracking* table.
Runtime dependencies belong in `dependencies`, tooling in `devDependencies`.

### Known drift (last reviewed 2026-11-06 — each is a backlog item, not a licence)

New features MUST comply fully and MUST NOT extend any of these deviations. Items retired by
`001-foundation-hardening` on 2026-09-21: `db push`, missing repository layer, raw `res.json`,
raw form/button tags, hardcoded English, `ar` locale gaps, misplaced dependencies, hard-coded
client API URL, unauthenticated organisation creation — all now enforced by automated tests.
Items retired by `003-rbac-permissions` on 2026-09-21: the `requirePermission` pass-through (spec §20
is now enforced per request and replayed by `tests/rbac/matrix.test.ts`), the closed organisation
endpoint, and PascalCase table names (all tables are snake_case plural, checked by
`tests/architecture/naming.test.ts`).

Item retired by `022-services-billing-payments` on 2026-10-07: the free-text `Service` status (now the `ServiceStatus` enum, with a data step in the `billing` migration).

Items retired by `004-audit-log` on 2026-09-21: the console-only audit middleware (spec §17 is now an
immutable, queued audit trail — `tests/audit/*`). Items retired by `005-auth-refresh-tokens` on
2026-09-22: the auth stubs (spec §6 flow — Redis refresh tokens with rotation, lockout, forgot/reset —
`tests/auth/*`).

Items retired by `006-branch-rooms-hours-holidays` on 2026-09-22: free-text `Room` enums and the
missing `Branch.code` database constraint (spec §5).

Items retired by `007-appointments` on 2026-09-22: free-text `Appointment` enums and the missing
`appointments` §19 indexes.

Items retired by `008-patient-timeline-duplicates` on 2026-09-22: the missing `patients` §19 indexes
(incl. the GIN trigram name index) and row-count-derived `patient_number` (now a per-organisation
`sequence_counters` table, atomic under concurrency).

- *1.4.0*: the clinic refresh lifetime (7 days, MVP v1.21) is longer than NIST SP 800-63B-4's AAL2 re-authentication
  guidance; accepted for now, to be reviewed with identity memberships (035).

## Development Workflow

Spec-Driven Development with GitHub Spec Kit (v1.x, Claude Code skills):

1. `/speckit-specify <description> — implements Spec §N …` — the `git` extension creates branch
   `NNN-short-name`; the spec is written to `specs/NNN-short-name/spec.md`. The description MUST
   cite the spec section(s) and the `phases.md` items covered.
2. `/speckit-clarify` — resolve ambiguities (optional but recommended for clinical modules).
3. `/speckit-plan` — produces `plan.md`, `research.md`, `data-model.md`, `contracts/`,
   `quickstart.md`. The plan's **Constitution Check** MUST evaluate the gates below.
4. `/speckit-tasks` — produces `tasks.md`.
5. `/speckit-analyze` — cross-artifact consistency; MUST pass before implementation.
6. `/speckit-implement` — executes tasks; tests run green before completion.
7. Record verified progress in `phases.md`, commit on an approved feature branch with Conventional Commits, and prepare a PR. Required CI must pass, applicable independent review must be complete, and the owner must approve the exact head SHA before SHA-conditional integration. Follow `docs/engineering-rules.md`; no automatic merge or direct master push. Missing CI coverage must be disclosed and cannot be bypassed. Merge and deployment authority remain separate.

**Constitution Check gates** (copy into every plan):

- [ ] Spec §§ cited; entities/endpoints/transitions match the MVP spec (I)
- [ ] `phases.md` items identified (II)
- [ ] All new strings keyed in `en` **and** `ar`; API messages via `req.t()` (III)
- [ ] No raw form/button tags; new primitives added to `components/ui/` (IV)
- [ ] All responses through `utils/response.ts` (V)
- [ ] Routes → controller → service → repository; validator on every write; Prisma migration
      committed; enums typed (VI)
- [ ] JWT + RBAC per §20 on every new route; audit entries for writes (VII)
- [ ] UUIDs, timestamps, soft delete, org/branch scoping, §19 indexes (VIII)
- [ ] Tests for acceptance criteria, state transitions and §21 edge cases (IX)
- [ ] New runtime dependencies justified in Complexity Tracking
- [ ] *1.2.0*: migrations compatible with the previous release (or marked `rollback-safe` with a
      reason); new public or expensive routes rate-limited; nothing sensitive logged
- [ ] *1.3.0*: organisation required in every clinic repository function touched; client-supplied ids
      resolved with the organisation; two-organisation tests; organisation status respected; platform
      routes behind the platform chain and matrix, never reachable with a clinic token; no patient
      data on platform answers; secrets envelope-encrypted and never returned; front-end code only
      from `packages/ui`
- [ ] *1.4.0*: new clinic tables carry `organization_id` with row-level rules (or are on the exempt list); queries run
      with the transaction-local organisation; cross-organisation work only through the audited bypass; new resources
      mapped to a module and narrowed by entitlements; support-session restrictions respected; privileged clinic
      sign-in needs the second factor

Branch naming: `feat/<feature>-<slice>` or an owner-approved equivalent, from verified updated master. Keep existing specification directory names. Small, scoped commits. Backend and frontend changes for one behaviour ship in the same feature.

## Governance

- This constitution supersedes `docs/rules.md` and `AGENTS.md` where they conflict; those
  documents hold the detailed conventions and MUST be kept consistent with it.
- Amendments are made through `/speckit-constitution` (or a direct edit of this file) in a commit
  that explains the change. Versioning is semantic: **MAJOR** for removing or redefining a
  principle, **MINOR** for adding a principle or materially expanding guidance, **PATCH** for
  clarifications and wording.
- Every `/speckit-plan` MUST include a filled Constitution Check; every violation MUST be
  justified in the plan's Complexity Tracking table or the plan is rejected.
- Code review verifies compliance with Principles III–VII on every merge; reviewers MAY block a
  merge that leaves a `phases.md` item incorrectly ticked.
- The "Known drift" list is reviewed whenever an item is retired; the entry is removed and this
  file receives a PATCH bump.

**Version**: 1.5.1 | **Ratified**: 2026-09-20 | **Last Amended**: 2026-12-19

*1.5.1 (2026-12-19)*: PATCH - the database row and the local-infra row name PostgreSQL 16 instead of 15, because 16 is what the harness, every CI service container and the clinic installation now run. No principle or rule changes; the entry exists because a reader of a standing-choice table needs to see when it last moved, which is the same reason 1.4.5 exists for a wording fix.

*1.5.0 (2026-12-15, owner engineering rules)*: expanded engineering workflow and governance via `docs/engineering-rules.md`; feature branches, mandatory PR and CI review, exact-SHA approval, test evidence, privacy, recovery and separate deployment authority. All nine existing principles remain intact. Historical 1.4.x no-PR/disabled-CI allowances are superseded for current integration.

*1.4.6 (2026-11-06)*: review of *Known drift*, as Governance requires when an item is retired: the `Branch.code` entry is removed, because 006 retired it (`@@unique([organization_id, code])`). No principle or rule changes.

*1.4.5 (2026-11-06, owner approval, audit DOC-02)*: wording only, no principle or rule changes - the queue library is BullMQ, and identity memberships are feature 035. The numbers in the 1.4.3 note below were a forecast; the features were built as billing 032, landing experience 033, data lifecycle 034, identity 035, landing body figure 036, reception decisions 037 and the second specialty (dermatology) 038.

*1.4.3 (2026-10-19, 030 dark mode)*: clarification — IV: every colour token has a dark value or is marked *same in
both themes* (light islands); feature numbering — dark mode took 030, so the public site and its `/api/public/*` routes
are feature **031**, and later SaaS features shift by one (billing 032, data lifecycle 033, identity 034, second
specialty 035).

*1.4.2 (2026-10-18, 029 analysis)*: clarifications only — workflow item 7 and the CI row: while the owner keeps GitHub CI
disabled (owner decision 2026-10-18), the same O10 checks run locally and are recorded in the feature's `quickstart.md`
before the merge; feature numbering — observability took 029, so the public site and its `/api/public/*` routes are
feature **030**.

*1.4.1 (2026-10-14, 028 analysis)*: clarification — VII names the clinic routes that run without a JWT in 028 (the
second sign-in step, authenticated by its challenge token; the support-session exchange, authenticated by its hand-off
code and the platform address list) and their rate limits.

*1.4.0 (2026-10-14, feature 028 platform commerce and growth, MVP v1.23)*: VII — mandatory second factor for clinic
Owners and Admins, support sessions; VIII — row-level security on every clinic table with an audited bypass, module
entitlements narrowing grants without hiding records from reading; IX — row-level contract tests as the application
role, entitlement tests on both sides, support-session restriction tests; Known drift — clinic refresh lifetime vs
NIST AAL2; a 1.4.0 Constitution Check gate.

*1.3.1 (2026-10-12, 027 analysis)*: clarifications only — VII names the platform sign-in routes that run without a
platform token (authenticated by their challenge / invitation token or session cookie); IV points at the kit in
`packages/ui`.

*1.3.0 (2026-10-12, feature 027 platform core, MVP v1.22)*: reference documents — `docs/saas-docs/` below
the MVP spec, `phases.md` Phases 7–11; VII — secrets may come from mounted files, the platform realm
(own secret, audience and cookie, allowed addresses on proxy and API, mandatory authenticator code,
step-up, idle timeout, its own route chain, no patient data, platform audit) and the future
`/api/public/*` rules; VIII — isolation by construction, platform-owned tenant lifecycle, envelope-
encrypted per-tenant secrets; IX — two-organisation, platform-matrix, realm and status tests;
Technology Constraints — workspaces, `packages/ui`, `admin/`, `landing/`, front-end checks on every
workspace, three-host web hosting; a 1.3.0 Constitution Check gate.

*1.2.0 (2026-10-09, feature 026 pilot readiness, MVP v1.21)*: VII — cookie-authenticated `refresh` /
`logout` and `GET /health/ready` join the public routes; per-address limits, allowed origins, security
headers, log redaction, hashed cookie-only refresh tokens and no default credentials in production;
Technology Constraints — runtime pin, deployment, file storage, CI and end-to-end rows; workflow — merge
only on green CI; a Constitution Check gate for rollback-safe migrations, rate limits and logging.
