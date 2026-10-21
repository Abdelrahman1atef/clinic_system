# AGENTS.md — rules for AI coding agents (Codex and any other agent)

These rules apply to every change an agent makes in this repository, however small. They summarise the binding
documents and the lessons of the 2026-10-19 project audit; when in doubt, the documents win:

1. `docs/mvp-specification-v1.md` — **the product spec, the source of truth** (index in `CLAUDE.md`).
2. `.specify/memory/constitution.md` — nine non-negotiable principles.
3. `docs/rules.md` — coding standards (i18n, design system, envelope, layering, security, git).
4. `CLAUDE.md` — project map and commands (written for Claude, true for every agent).

Most rules below name the **test that fails** when they are broken. Run that test; never weaken or skip it.

---

## 1. Scope — do the task you were given, nothing more

- Small, single-purpose tasks. Do not refactor, rename, reformat or "tidy" code you were not asked to touch.
- **The spec decides behaviour.** If the task needs behaviour the spec does not describe (a new rule, field, status,
  permission, endpoint or screen), stop and write a short proposal instead of coding it. Bug fixes that make the code
  match the spec are fine.
- No new dependency (npm package, Docker image, service) without the owner's approval.
- If a file, rule or test you would need to change is not in your task, say so in your report; do not change it.
- Ask (or stop and report) when: the spec and the code disagree, a test you did not touch fails, the fix needs a
  migration, a permission change, a money or security change you are not sure about, or more than ~5 files.

## 2. Safety — never

- Never `git push`, merge into `master`, rebase or reset shared branches, force anything, delete branches, or use
  `--no-verify`. Work on your own branch (`bugfix/<slug>`, or the branch you were given) and leave commits for review.
- Never touch another worktree or the main checkout if you were given a worktree (other agents work there).
- Never edit, print or commit `.env*` files, keys, tokens or passwords; never paste their values into logs, reports or
  commit messages. Never run anything against production or a third-party system.
- Never delete data, drop databases you did not create, run `docker system prune`, or stop containers you did not
  start. `prisma migrate reset` / `db push` are forbidden on shared databases.
- Never disable a security control, a test, a lint rule or an architecture check to make something pass.

## 3. Shared machine — other agents run here too

- **Your own test database and Redis index.** Before any server Jest run set
  `DATABASE_URL` = the `server/.env.test` URL with the database renamed to `clinic_system_<you>_test` (must end in
  `_test`) and `REDIS_DB` = an index nobody else uses (e.g. 7). `tests/setup/env.ts` keeps both. Never use
  `clinic_system_test` while another agent's suite may be running.
- **One test runner at a time on this machine.** Before starting Jest, Vitest, Playwright or a build, check that no
  other runner is active (PowerShell:
  `Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -match 'jest|vitest|playwright' }`)
  and wait if one is. Typechecks and lint are light and may run any time.
- Run **one test file or one `server/tests/<folder>`** at a time (`npx jest <path> --maxWorkers=1 --forceExit`;
  `npx vitest run <file> --maxWorkers=1`). Never the whole suite unless the owner asked for it. With little free memory,
  run a large folder file by file: one Jest process holding a whole folder grows until hooks time out or the heap runs
  out — a failure that disappears when the file runs alone is that, not a product defect (still re-run it to green).
- Never start dev servers on the standard ports (5000, 5173, 5174, 4321) — someone may be using them.

## 4. How to do a task (every time)

1. Read the task, the spec section it touches and the code around it. Find the owning module/layer.
2. **Write the failing test first** and run it — see it fail for the reason you expect (keep that output for the report).
3. Make the smallest fix in the owning layer. Match the surrounding code's style, naming, comment density and idiom.
4. Run the test again (green), then the whole folder it lives in, the typecheck and the lint of every workspace you
   touched (`npm run typecheck`, `npm run lint` in `server/`, `client/`, `admin/`, `landing/`, `packages/ui/`).
5. Commit: one fix per commit, Conventional Commits (`fix(module): what the user sees now`), body = why.
6. Report: what changed, the failing-then-passing evidence, what you did **not** verify, anything you think is still
   wrong. Never claim a check passed that you did not run.

---

## 5. Server rules (`server/`)

**Layers** — `routes → validator → controller → service → repository`. Prisma only in `*.repository.ts` (and db config);
controllers hold no logic, no Prisma, no bcrypt/jwt. Every module has the five files. *Guard: `tests/architecture/layering.test.ts`.*

**Responses** — every response through `utils/response.ts` (`successResponse`, `errorResponse`, `fileResponse`…); no
`res.json/send/status` elsewhere. Validator messages are `msg('<key>', field)` keys, never string literals.
Errors are `AppError` / the factories in `shared/errors.ts` with a translation key. *Guard: `envelope.test.ts`.*

**Routers** — always `Router({ caseSensitive: true })` (or `{ caseSensitive: true, mergeParams: true }`). The audit
trail and the support-session rules depend on exact paths. *Guard: `routing.test.ts`.*

**Access control** — every route sits behind `authenticate` and `requirePermission` / `requirePermissions` /
`requireAnyPermission` with the §20 resource and action; scopes (own / summary / financial) are applied in the service.
A new or changed route must be added to the contract the matrix tests replay (`tests/rbac/matrix.test.ts`,
`tests/architecture/auth-matrix.test.ts`); a platform route to `tests/platform/routes.fixture.ts` and the platform
matrix. *Guards: those tests.*

**Owner rules (spec §6 rule 26)** — only an Owner changes another Owner's e-mail, password, status, deletion or second
factor; the `subscription`, `support_access` and `tenant_data` grants belong to the Owner role only
(`config/permissions.ts` `OWNER_ONLY_RESOURCES`, mirrored in `client/src/pages/AdminRoles.tsx`). E-mail addresses are
stored and compared in lower case.

**Audit trail** — writes are recorded by `middleware/audit.middleware.ts` from `modules/audit/audit.registry.ts`; a new
write route needs its registry entry (or `selfAudited` if the service records it), a sensitive read its `readSubs` entry.

**Permissions** — a new permission pair = `config/permissions.ts` (catalogue + default grants) + a migration data step
+ the §20 matrix + its module in `config/modules.ts` + labels `resources.<r>` / `actions.<a>` in both client locales.
*Guards: `modules.test.ts`, `tests/rbac/*`, `client/src/test/permission-labels.test.ts`.*

**Tenancy** — every repository function takes the organisation and scopes by it (no optional/defaulted organisation
parameter). Every new table holding clinic data has `organization_id` and a **forced row-level-security policy** in its
migration (child tables fill it from the parent by trigger). The cross-organisation `bypassDb` client is used only from
its allow-list. Never `$transaction([...])` (array form). Cache keys only via `cacheKey(orgId, …)` builders.
*Guards: `tenant-scope.test.ts`, `rls.test.ts`, `bypass-usage.test.ts`, `no-array-transaction.test.ts`, `security.test.ts`.*

**Tenant lifecycle (034, spec §25 part 4)** — every model with `organization_id` is classified in
`shared/tenant-tables.ts` (deleted with the clinic, kept, or not exported) so export and deletion stay complete; a new
clinic table without a class fails `tenant-tables.test.ts`. The deletion order is derived from the schema
(`deletionOrder()`), never hand-written. `deleted` is a terminal organisation status: a missing organisation reads as
deleted, and no sign-in, request, job, link or address may reach it. Export and deletion run inside the organisation's
context (application client, row-level security). Secrets (password hashes, second-factor secrets, domain tokens) never
enter an export.

**Clinic addresses (034, spec §6 rule 27, §25 L12–L18)** — the host never grants access: a session belongs to the
account's organisation, a sign-in on another clinic's address answers a hand-over (no cookie there), and a refresh from
a foreign address is refused (`wrong_host`). Allowed origins come from `isAllowedOrigin` (configured + clinic
addresses), host look-ups from `shared/tenant-hosts.ts` (call `invalidateHosts()` after a slug or domain change), mail
links from `shared/app-url.ts` `appUrlFor`. `/internal/*` is for the proxy only (404 on every public site — keep the
`@internal` block in the Caddyfile's `(clinic_app)` snippet). DNS look-ups go through the `tenant-domain.dns.ts` seam
(tests use `setTxtResolver`), never a live resolver in tests. *Guards: `tests/domains/*`, `caddy-domains.test.ts`.*

**Transactions** — inside `prisma.$transaction(async (tx) => …)` every query goes through `tx`; a query on `prisma`
there takes a second pooled connection (the AUD-14 detector logs "Query on a second connection inside a transaction").
Pass `tx`/`db` down instead of calling a service that uses `prisma`.

**Concurrency (never check-then-write)** — status changes and edits write conditionally on what was read
(`updateMany({ where: { id, status: <read status> } })` or `updated_at`; 0 rows → 409 `errors.stale_update`); counters
move in the same transaction; bookings take the provider-day advisory lock and re-check conflicts inside it; billing
runs under `withLock('billing:org:<id>:lock')`; gateway calls carry idempotency keys. Test races with **forced
interleavings** (`jest.spyOn` on the repository read, then run the competing request inside it), never with timing.

**Money** — clinic billing: decimal strings with the helpers in `shared/money.ts` / `shared/billing-math.ts` (mirrored
in the client and parity-tested against `tests/fixtures/*-reference.json` — change both sides together). Platform billing:
integer halalas in `shared/subscription-math.ts`. Never JavaScript floats for money. A shared e-invoice is never edited —
corrections are credit notes. Card data never reaches our servers (`docs/rules.md` §8.6).

**Time** — clinic days are the organisation's local day (helpers in `shared/time.ts`, report `localDay`); never use
`toISOString().slice(0, 10)` for a clinic date. Store `HH:mm` for times of day.

**Security** — raw SQL only as tagged templates / `Prisma.sql` with bound values (no `$queryRawUnsafe`, no `Prisma.raw`);
`jwt.verify` with pinned algorithms; client address only via `shared/request-meta.ts`; public or cheap-to-hammer routes
behind `rateLimit({...})` with a `RATE_LIMIT_*` default; `/api/public` writes need the proof-of-work and address limits;
uploads are typed by content (`shared/file-signature.ts`); downloads stream through `fileResponse`; secrets are sealed
with `shared/secret-box.ts`; production refusals in `config/env.ts` are never relaxed. *Guard: `security.test.ts`.*

**Logging** — only `config/logger.ts` / `logEvent`, literal message strings, never a request body, headers, query,
patient object, token, password, phone, national id or clinical text; a new event name goes into
`shared/log/events.ts`. No `console.*`. *Guard: `logging.test.ts`.*

**Migrations** — `npm run prisma:migrate -- --name <slug>` only (never `db push`); additive by default; a destructive
step needs `-- rollback-safe: <reason>`; data steps must be idempotent and work under row-level security. Run
`node scripts/check-migration-safety.mjs` and a `prisma migrate diff` check. *Guards: `migration-safety.test.ts`,
`migrations.test.ts`, `naming.test.ts` (tables `snake_case` plural).*

**Language** — every user-facing string is a key read with `req.t()`, present in `src/config/locales/en` **and** `ar`.

**Jobs, CLIs, scripts** — run each unit of work as its organisation (`runAsOrganization`); jobs skip clinics that are not
active (`shared/tenant-status.ts`); seed/demo/perf scripts call `assertNotProduction`. A daily lifecycle duty is a step
registered with `registerLifecycleStep` by its own service (034 `modules/lifecycle`), each step independent and
idempotent (a step that fails must not stop the others; deletions resume from their checkpoint).

## 6. Clinic app, console and public site (`client/`, `admin/`, `landing/`, `packages/ui/`)

- **Kit only** — pages, layout and components use the kit (`components/ui` / `@clinic/ui`): no raw `<input>`, `<select>`,
  `<textarea>`, `<button>`, `<form>`-level hacks. New shared UI goes into `packages/ui` with its tests.
  *Guard: `checkNoRawTags` (client `design-system.test.ts`, admin `architecture.test.ts`).*
- **Design tokens only** — `bg-primary`, `text-md`, `p-ds-5`…; no hex/rgb, no Tailwind palette classes, no arbitrary
  colours/radii/shadows; logical utilities (`ms-`, `pe-`, `start-`, `border-s`) so Arabic mirrors without `rtl:`.
  Both themes (light and dark) must stay readable. *Guards: `checkTokensOnly`, `tokens.test.ts`, kit theme tests.*
- **Language** — every visible string (and every `aria-label`) through `t()`; each key in `en` **and** `ar`
  (`public/locales/{en,ar}`); kit keys defined in each app. Dates through `dateLocale()` (Gregorian Arabic), never a bare
  `ar-SA` or the browser locale. *Guards: `locales.test.ts`, `checkLocaleParity`, `checkKitKeys`, `checkGregorianDates`.*
- **API** — axios only in `src/api/client.ts`; endpoint helpers in `src/api/*.ts`; no hard-coded backend address. The
  access token lives in memory only; nothing about the session in browser storage. *Guards: client/admin architecture tests.*
- **Permissions in the UI** — show an action only when the user can do it (`usePermissions().can`, the Owner rules);
  the API still enforces everything. Do not offer what the server will refuse.
- **Accessibility** — every control has a visible label or an `aria-label`; dialogs are the kit `Modal`; everything
  works with the keyboard; nothing relies on colour alone.
- **Fewer steps (`docs/rules.md` §6a)** — a feature needs a one- or two-click way in from the screen where users expect
  it; a component that is never mounted is not done. Keep typed input safe (never drop what the user typed).
- **Mirrors** — rule files mirrored between server and client (billing math, intake, perio, placeholders, periods,
  segment filters, Arabic folding) change together and keep their shared fixtures passing.
- **CSP** — no inline scripts; `theme-init.js` stays first in `<head>`.
- **Public site** — no claim the product cannot back (`landing/scripts/check-claims.mjs`); keep within the JS budget
  (`check-budget.mjs`).

## 7. Docs that move with code

- Behaviour that the spec does not yet describe → a spec amendment **before** the code (owner's decision).
- A finished user-visible change → a line in `docs/status-report.md` (feature log / hand-off) when your task says so;
  owner decisions you uncover → `docs/todo-later.md`; new commands or folders → `CLAUDE.md` map.
- New environment variable → `config/env.ts` (validated, with a safe default), `server/.env.example`,
  `deploy/env.production.example` when production needs it, and spec App. B.

## 8. Definition of done (check every item)

- [ ] A test that failed before the change and passes after it (red output kept for the report).
- [ ] The touched test folder(s) pass; no test was skipped, weakened or deleted to get there.
- [ ] `npm run typecheck` and `npm run lint` clean in every workspace you touched.
- [ ] Architecture tests of the touched workspace pass (`server/tests/architecture`, client/admin `architecture.test.ts`).
- [ ] New strings in both languages; new routes in the matrices; new tables with row-level security; new events in the
      catalogue; new env vars documented.
- [ ] One Conventional Commit per fix on your branch — not pushed, not merged.
- [ ] A short report: what changed, evidence, what was not verified, open questions.

## 9. Mistakes this codebase has already paid for (do not repeat)

- Matching paths case-insensitively in one layer and exactly in another (audit and support-session bypass).
- Reading a status, then writing without a condition (double charges, double no-show counts, overwritten check-ins).
- Calling `prisma` inside a transaction; numbering a document before locking its row.
- A clinic created through a path that skips part of provisioning (specialties, phone) — every creation path must give
  the same result as the console's `provisionTenant`.
- Asking the user for a value and then dropping it (sign-up mobile and city; text left in a list field).
- Offering an action in the UI that the API refuses; raw translation keys on screen; labels missing in Arabic.
- Test fixtures that hide production behaviour (e.g. a trigger that gives every test organisation a specialty) — when a
  fix depends on such a fixture, write the test without it.
- Using `toISOString()` for a clinic's day, floats for money, or the browser locale for dates.
