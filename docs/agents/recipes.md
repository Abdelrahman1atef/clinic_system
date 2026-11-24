# Recipes — the checklists for common changes

Each recipe lists every place a change of that kind must touch; the named tests fail when one is missed. Read
`AGENTS.md` first (lanes, gate, rules). Copy the nearest existing example — it is named in each recipe.

## A table (with or without a migration you write by hand)

1. `server/prisma/schema.prisma`: `@@map("snake_case_plural")`, UUID primary key, `organization_id` (clinic data),
   `created_at` / `updated_at`, `deleted_at` when the record is soft-deleted, the §19 indexes. Enums `UPPER_SNAKE` names
   in code, values as the spec writes them.
2. Create the migration on your own development database: `npm run prisma:migrate -- --name <slug> --create-only`
   (never `db push`), then hand-edit the SQL:
   - row-level security for a clinic table — copy the block from
     `prisma/migrations/20261023120000_dermatology_module/migration.sql` (`ENABLE` + `FORCE` + the `tenant_isolation`
     policy); a child table without its own `organization_id` input gets the `fill_organization_id('<parent>','<fk>')`
     trigger (pattern `20261014100200_row_level_security`);
   - a new enum **value** goes in its own migration (`ALTER TYPE … ADD VALUE IF NOT EXISTS 'x'` — it cannot be used in
     the transaction that adds it; pattern `20261019110000_user_status_invited`);
   - data steps idempotent (`ON CONFLICT DO NOTHING`, guarded updates), working under row-level security;
   - destructive steps only by expand → migrate → contract, with `-- rollback-safe: <reason>`
     (`docs/operations/release-rollback.md`); a risky change gets a script in `prisma/rollback/` and a test (035).
3. `npx prisma generate` (a stale client fails every suite with TS7053 on `prisma[resource.model]`).
4. Classify the table in `src/shared/tenant-tables.ts` (KEEP / DELETE / NOT_EXPORTED) and list secret columns in
   `EXCLUDED_COLUMNS`. A global (platform) table goes on the RLS `EXEMPT` list in `tests/architecture/rls.test.ts` only
   with the owner's approval.
5. Checks: `node scripts/check-migration-safety.mjs`; `tests/architecture/{rls,tenant-tables,naming,migrations,
   migration-safety}.test.ts`, `tests/rls/contract.test.ts`, an isolation test with two organisations
   (`tests/isolation/*`).

## A permission or a clinic route

1. The spec first: a §20 row (resource × action × role) — a new pair is a Lane 3 change (owner).
2. `src/config/permissions.ts`: `PERMISSION_MATRIX` + `DEFAULT_ROLE_GRANTS` (+ `OWNER_ONLY_RESOURCES` and its mirror in
   `client/src/pages/AdminRoles.tsx` when Owner-only); `src/config/modules.ts` `moduleOf` (`tests/architecture/modules.test.ts`).
3. A migration data step granting the pair to existing system roles + its replay test
   `tests/migrations/<x>-grants.test.ts` (pattern `derm-grants.test.ts`).
4. Router `Router({ caseSensitive: true })`, `authenticate`, `requirePermission(…)` (or `requirePermissions` /
   `requireAnyPermission`), a validator on every write, the right mount order in `app.ts`.
5. Audit: `modules/audit/audit.registry.ts` (`readSubs` for a sensitive read, `softDelete`, `selfAudited` when the
   service records its own entry).
6. Support sessions and suspended clinics: writes are refused by default; a read-like POST goes on `READ_LIKE_WRITES`.
7. Tests: a row in `tests/rbac/matrix.test.ts`, the route in `tests/architecture/auth-matrix.test.ts` `CONTRACT`.
8. Client: the `api/*.ts` helper, `can()` / `hasModule()`, `RequirePermission` on the route, the menu entry
   (`layout/navigation.ts`), labels `resources.<r>` / `actions.<a>` in `en` and `ar` (`permission-labels.test.ts`).
   A records module of a specialty the clinic does not hold reads as read-only — gate screens on `hasModule` too.

## A platform (console) route

`src/platform.router.ts` + `config/platform-permissions.ts`; `tests/platform/routes.fixture.ts` (`PLATFORM_ROUTES`
and `CONTRACT`); a platform audit action (`tests/platform/audit-actions.test.ts`); step-up for risky actions;
`tests/platform/no-patient-data.test.ts`; the console mirror `admin/src/permissions.ts`.

## A public route (`/api/public`)

`src/public.router.ts`; proof of work (`requirePow`) and the address limit for writes; answers that echo nothing
back; its own `RATE_LIMIT_*` default in `config/env.ts`; `tests/architecture/auth-matrix.test.ts` `PUBLIC`.

## A specialty module (038 is the pattern)

Own tables (`<prefix>_*`, never a column on a core table), a module in `config/modules.ts` (`ModuleSpecialty`), a
resource with grants, the module on the plans through a data step, the specialty's registry move guarded, starter
content through `shared/specialty-seeders.ts` (insert-only, never in a migration), clinical photographs only through
`documentService.upload`, the hub tab / visit step lazy-loaded and gated on `hasModule`.

## A job, a scheduler or a daily step

BullMQ queue in `shared/queue.ts` style, `instrumentWorker` + `withJobContext`, each unit of work in
`runAsOrganization`, skip clinics that are not active (`shared/tenant-status.ts`), a Redis lock where two runs could
overlap, a CLI `src/cli/<x>-tick.ts --at <ISO>` (+ `scripts/` tsx wrapper if the others have one), a test that runs
the tick at a fixed time. A daily lifecycle duty = `registerLifecycleStep` in its own service.

## An environment variable

`src/config/env.ts` (validated, safe default, production refusal if it must be set), `server/.env.example`,
`deploy/env.production.example` when production needs it, MVP spec App. B, `docs/operations/*` runbook if operators
set it. A new variable is a Lane 3 change when it is a secret or a security switch.

## A kit component (`packages/ui`)

The component + its test in `packages/ui/test/`, tokens only (each new colour token has a dark value or is listed in
`SAME_IN_BOTH_THEMES`), keys defined in each app that uses it (`checkKitKeys`), the gallery entry
(`client/src/pages/dev/Gallery.tsx`, `gallery.test.tsx`). A light island (charts, odontogram) is listed in
`client/src/test/light-islands.test.tsx`.

## A user-visible flow

Stories `docs/user-stories-and-workflows.md` + `.ar.md` (same ids, same steps, the real labels), the Help topic if the
screen has one (`components/help/helpTopics.ts`, `public/locales/{en,ar}/help.json`), a one- or two-click way in from
where users expect it (`docs/rules.md` §6a).

## Caching a view's data (069)

Pick the method with `choosePolicy` (`client/src/api/cache/policy.ts`) or name a preset:

| Data | Preset | Method |
|---|---|---|
| Catalogues, pick lists (services, roles, drugs, templates) | `reference` | cache-first, 10 min |
| Clinic set-up (branches, rooms, hours, providers, organisation switches) | `settings` | cache-first, 1 min |
| One record you reopen (patient, visit, plan) | `record` | stale-while-revalidate, 30 s |
| Lists and searches | `list` | stale-while-revalidate, 15 s |
| Today's board, waiting room, notifications | `live` | network-first, last answer only when the service is down |
| Money, decisions, balances | `money` | network-only, never kept |
| Exports, downloads, previews | `oneOff` | network-only |

- A view: `useCachedQuery(['patient', id], () => patientsApi.get(id), { policy: 'record', tags: ['patients'] })`
  (`client/src/hooks/useCachedQuery.ts`); `tags` = the resources (first path segment) the answer is built from.
- A read every screen repeats: add it to `CACHED_ROUTES` (`client/src/api/cache/routes.ts`) — catalogues and set-up only;
  `src/test/api/cache/policy.test.ts` refuses patient, money, report, file and sign-in paths. A resource built from another
  one goes in `ALSO_INVALIDATES`; a save that is not a data change goes in `BACKGROUND_WRITES`.
- One call: `api.get(url, { cache: 'list' })`, or `cache: false` for never. Nothing is ever written to page storage.
