# Tasks: Text Suggestions for Long Text Fields (040)

**Input**: `specs/040-text-suggestions/` — spec.md (US1–US3), plan.md (decisions D1–D11, field → context mapping),
quickstart.md. Tests are written first and run red, then the build makes them green. Server tests run on the session's
own test database (`clinic_system_040_test`, Redis index 11), one process at a time.

## Phase 1: Setup

- [X] T001 MVP spec amendment v1.36 (`docs/mvp-specification-v1.md`): header entry, §3 *Text Suggestions Amendment*
  S1–S10 (entity, rules, endpoints), §20 rows and the v1.36 note
- [X] T002 Schema: enums `TextSuggestionContext` (14 values) and `TextSuggestionLanguage` (`ar`, `en`), model
  `TextSuggestion` → `text_suggestions` (`organization_id` default from `app.organization_id`, `user_id` nullable FK,
  `title` varchar(80), `body` varchar(2000), `sort_order`, `is_active`, `seed_key` varchar(80), `search_text`,
  timestamps, `deleted_at`; indexes `(organization_id, context, is_active)`, `(user_id)`, unique
  `(organization_id, seed_key)`); back-relations on Organization and User
- [X] T003 Migration `server/prisma/migrations/20261023140000_text_suggestions/migration.sql`: enums, table, indexes,
  FKs, `ENABLE`/`FORCE ROW LEVEL SECURITY` + `tenant_isolation` policy; DATA STEP 1 — `text_suggestions` read / write
  permission rows and the system roles' grants (`ON CONFLICT DO NOTHING`); `check-migration-safety` clean

## Phase 2: Tests first (run red)

- [X] T004 [P] `server/tests/text-suggestions/crud.test.ts` — create mine / clinic (write grant), validation (lengths,
  context and language enums, scope), update and soft delete by owner, another user's personal row 404, clinic row
  without write 403, personal cap 409, audit rows (create, update, delete)
- [X] T005 [P] `server/tests/text-suggestions/list.test.ts` — list merges clinic + mine with `scope`, inactive and
  deleted rows hidden, another user's personal rows hidden, `q` folded search (Arabic forms, digits), order, manage
  list (inactive included, personal excluded, 403 without write)
- [X] T006 [P] `server/tests/text-suggestions/seed.test.ts` — every context has starter rows in both languages within
  limits; seed inserts once (second run adds nothing), an edited or deleted seeded row is never rewritten;
  `createOrganization` and `provisionTenant` and `provisionAllOrganizations` seed
- [X] T007 [P] `server/tests/text-suggestions/isolation.test.ts` — two clinics: lists, updates and deletes of the other
  clinic's rows are not found; row-level security as `clinic_app` with the other clinic's context returns nothing
- [X] T008 [P] `server/tests/migrations/text-suggestions-grants.test.ts` — data step replay grants read to six roles and
  write to Owner/Admin, once
- [X] T009 [P] Matrix rows: `tests/rbac/matrix.test.ts` (list, manage, create mine / clinic, update, delete),
  `tests/architecture/auth-matrix.test.ts` CONTRACT
- [X] T010 [P] Client tests: `client/src/test/components/text-suggestions/{insertText,SuggestionsDialog,
  SuggestedTextarea}.test.tsx`, wiring on the visit page (chief complaint, examination) and the procedure dialog,
  `client/src/test/pages/AdminTextSuggestions.test.tsx`; kit `packages/ui/test/Textarea.test.tsx` (label action)

## Phase 3: Build server

- [X] T011 `config/permissions.ts` rows `text_suggestions` read (all six) / write (Owner, Admin); `config/modules.ts`
  `core.encounters` += `text_suggestions`; locales (errors, messages, validation field names) EN/AR
- [X] T012 `shared/tenant-tables.ts` — `TextSuggestion` in DELETE (exported)
- [X] T013 Module `server/src/modules/text-suggestion/` — constants (contexts, languages, limits), seed (bilingual
  starter set, 14 contexts × 6–8 × 2 languages), repository (Prisma only), service (list, manage, create, update,
  remove, seedOrganization), validator, controller, routes (`Router({ caseSensitive: true })`); mounted in `app.ts`;
  audit registry entry (`softDelete`)
- [X] T014 Seed calls: `organization.service` createOrganization, `platform-tenant.service` provisionTenant,
  `permission.service` provisionAllOrganizations, `scripts/seed.ts`

## Phase 4: Build client

- [X] T015 Kit: `FormField` `action`, `Textarea` `labelAction` (packages/ui)
- [X] T016 `client/src/api/text-suggestions.ts` (types, `TEXT_SUGGESTION_CONTEXTS` mirror, list / manage / create /
  update / remove)
- [X] T017 `components/text-suggestions/` — `insertText.ts` (S5 rule, max length), `SuggestionsDialog` (search, groups,
  language order, insert, save / edit / delete mine, Done, portal), `SuggestionsButton`, `SuggestedTextarea`
- [X] T018 Wire every field of plan.md *Field → context* (US1)
- [X] T019 `pages/AdminTextSuggestions.tsx` (US3) — context and language choice, table, add / edit dialog, move up /
  down, active toggle, delete; lazy route `/admin/text-suggestions` behind `text_suggestions:write`; nav item under
  Administration; help topic `use_text_suggestions` (help.json EN/AR)
- [X] T020 Locales EN/AR: `text_suggestions.*`, `nav.text_suggestions`, `resources.text_suggestions`

## Phase 5: Polish

- [X] T021 Docs: user stories EN/AR (US-ALL-11, US-ADM-15, mentions in US-DOC-03 / US-AST-02 / US-AST-03), phases.md,
  specs/README.md row 040, docs/status-report.md row + hand-off, CLAUDE.md `# 040` block, docs/todo-later.md (owner
  review of the starter texts)
- [X] T022 Gate: new server suites, touched folders (architecture, rbac, migrations, isolation, rls, modules, locales,
  clinical-catalog seed callers), server typecheck + lint + migration safety; client suites for touched components /
  pages + locales + tokens + architecture, client typecheck + lint + build:check; kit tests; numbers in quickstart.md

## Dependencies

T001–T003 → T004–T010 (red) → T011–T014 → T015–T020 → T021–T022. T015 before T017; T016 before T017–T019.

## Implementation strategy

MVP = US1 (insert from the clinic's starter list on the visit) — server list + seed + the dialog on the visit page.
US2 (personal suggestions) and US3 (admin page) follow on the same table and endpoints.
