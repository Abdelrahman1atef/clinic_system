# AGENTS.md — rules for AI coding agents (Codex and any other agent)

These rules apply to every change an agent makes in this repository, however small. They summarise the binding
documents and the lessons of the 2026-10-19 project audit; when in doubt, the documents win:

1. `docs/mvp-specification-v1.md` — **the product spec, the source of truth** (index in `CLAUDE.md`).
2. `.specify/memory/constitution.md` — nine non-negotiable principles.
3. `docs/rules.md` — coding standards (i18n, design system, envelope, layering, security, git).
4. `CLAUDE.md` — project map and commands (written for Claude, true for every agent).

Most rules below name the **test that fails** when they are broken. Run that test; never weaken or skip it.

**Codex: read §0 and §2 before anything else.** Codex does small tasks only; a big task is blocked at once with the
notice in §0. The owner's Claude Code sessions build features, review every Codex branch and do every merge (§2).

---

## 0. Task size — Codex does small tasks only; big tasks are blocked

Decide the size **before you change anything**, from the whole goal of the task — not from the first file you would
touch. When in doubt, it is big.

**Small — do it** when every point holds:

- **S1** One clear goal, and the cause or the place to change can be found in a few minutes of reading.
- **S2** One module or one screen (plus its tests and its `en`/`ar` locale keys).
- **S3** At most 5 files and about 150 changed lines of source (tests and locale files do not count).
- **S4** It follows a pattern that already exists — doing what a sibling screen, module or test already does (copying
  code from one place to another the same way) is the ideal small task.
- **S5** The spec already allows the result: the change makes the code match the spec, or changes *how* a screen gets a
  job done without changing *what* the spec says (who may do it, statuses, required data, amounts, limits, rule text).

Typical small tasks: a wrong or missing translation; a raw translation key on screen; a label or `aria-label`; a
layout, spacing or token fix on one screen; a **small flow change on one screen** (a shortcut button or link to an
existing page, a pre-filled field, a default choice, focus or scroll after an action, keeping typed input, the order
of sections) as long as S5 holds; a bug with a clear cause inside one module; showing an existing field or filter that
a sibling screen already shows; a missing test for behaviour that already exists; a typo in a doc you may edit (§2).

**Big — blocked.** Any one of these makes the whole task big:

- **B1 Database** — a schema change, Prisma migration, data step, index or enum value; anything in `server/prisma/`.
- **B2 API contract** — a new or changed route, request or response shape; a new module, page, job or CLI.
- **B3 Access and security** — sign-in, sessions, cookies, JWT, second factor, passkeys, passwords, permissions and
  roles (`config/permissions.ts`, `config/platform-permissions.ts`, spec §20), the Owner rules, tenancy and
  `organization_id` scoping, row-level security, the bypass client, the audit trail, support sessions, rate limits,
  CORS, CSP, Caddy, secret sealing, webhook signatures, the outbound address guard, uploads and downloads, `/api/public`
  and its proof of work, clinic addresses and domains.
- **B4 Money and legal records** — clinic billing (invoices, payments, refunds, credit notes, insurer payments, VAT,
  no-charge visits), subscription billing, the payment gateway, e-invoicing, `shared/money.ts`, `billing-math.ts`,
  `subscription-math.ts`.
- **B5 Rules kept in two places** — any server/client mirror with a shared fixture (billing math, intake, perio,
  message placeholders, report periods, segment filters, Arabic folding, teeth).
- **B6 States and timing** — state machines (appointment, visit, plan, invoice, subscription, clinic status, campaign,
  message), locks, transactions, concurrency, queues, schedulers, ticks, export and deletion.
- **B7 New behaviour** — anything the spec does not describe or describes differently: a new rule, field, status,
  permission or screen, or a flow change that changes *what* the spec says. It needs a spec amendment and the owner.
- **B8 Size** — more than one module or screen, more than 5 files or about 150 lines of source; any refactor, rename or
  file move; a change to the props or behaviour of a shared kit component (`packages/ui`).
- **B9 Tooling** — adding or upgrading a dependency; any `package.json` or `package-lock.json`; TypeScript, Vite,
  Astro, lint or test configuration; CI; Docker; `deploy/`; backups; a new environment variable.
- **B10 Performance** — caching, indexes, query shape, bundle size, or anything that has to be measured.
- **B11 Unclear work** — the task is vague, needs a product decision, the spec and the code disagree, or a test you did
  not touch fails and you cannot explain why within a few minutes.
- **B12 Planning documents** — a new feature, any Spec Kit step (`/speckit-*`), `specs/`,
  `docs/mvp-specification-v1.md`, `.specify/`, `phases.md`, or any other file §2 says Codex never edits.
- **B13 Other people's git work** — merging, rebasing, resolving conflicts, another agent's branch or worktree, or a
  file an open branch is changing (the conflict check in §2).
- **B14 Outside world** — production, real third-party services, real patient data, secrets.

**A big task is blocked at once.** Do not start it, do not do "just the easy part", change no file. Read only what you
need to name the reason, answer the coworker with this notice (fill in the brackets) and stop:

```text
⛔ BLOCKED — big task (AGENTS.md §0). Codex will not do it.
Task: [one line]
Why it is big: [the rules it hits, e.g. "B1 needs a migration; B3 changes a permission"]
What I read: [files or spec sections] — no file was changed.
Next step: tell the owner. A big task starts only after the owner says "go", and it is done with Claude Code
(a stronger model), not Codex. Claude can split it into small Codex task cards.
```

- **The owner's "go" does not make a big task small.** It starts the task for Claude Code, not for Codex.
- **A task card written by Claude or the owner** and marked `Size: small (Codex)` counts as small, as long as the work
  stays inside what the card lists (files, tests, commits). Anything outside the card is blocked.
- **Do not split a big task yourself** into small pieces to get around this rule; only a task card can split it.
- **A small task that turns big while you work** (you find a migration, a permission, a money rule, a sixth file, a
  failing test you cannot explain): stop at once, commit nothing, leave the change uncommitted in your worktree, and send
  the notice with an extra line `Found while working: [what]`. The coworker decides whether to discard it.

## 1. Scope — do the task you were given, nothing more

- Small, single-purpose tasks (§0). Do not refactor, rename, reformat or "tidy" code you were not asked to touch.
- **The spec decides behaviour.** If the task needs behaviour the spec does not describe (a new rule, field, status,
  permission, endpoint or screen), stop — it is big (B7). Bug fixes that make the code match the spec are fine.
- No new dependency (npm package, Docker image, service) — big (B9).
- If a file, rule or test you would need to change is not in your task, say so in your report; do not change it.
- Ask (or stop and report) when the spec and the code disagree, or a test you did not touch fails (B11).

## 2. Git, branches and review — working beside Claude

The owner's Claude Code sessions build the features (`NNN-short-name` branches), run audits and fixes (`bugfix/<slug>`)
and own `master`, every merge and the shared documents. Several of them may be working at the same time.

- **One task = one branch** `codex/<short-slug>`, made from the latest `origin/master`
  (`git fetch origin` then `git switch -c codex/<slug> origin/master`). Never commit on `master`, on a feature or
  `bugfix/` branch, or on another agent's branch. On the owner's machine work only in the worktree you were given (for
  example `D:\Programing\Projects\clinic_system-codex`), never in the main checkout `D:\Programing\Projects\clinic_system`.
- **Conflict check before the first edit**: `git fetch origin`, then `git branch -r --no-merged origin/master` lists the
  open branches; for each one, `git diff --stat origin/master...origin/<branch>`. If a file you need is changed there,
  stop and tell the coworker "wait until `<branch>` is merged" (B13).
- **Files Codex never edits** (they decide behaviour or belong to the owner and Claude): `docs/mvp-specification-v1.md`,
  `.specify/`, `specs/`, `phases.md`, `CLAUDE.md`, `AGENTS.md`, `docs/rules.md`, `docs/status-report.md`,
  `docs/todo-later.md`, `docs/audits/`, `.github/`, `deploy/`, `server/prisma/`, every `package.json` and
  `package-lock.json`, `tsconfig*.json`, `vite.config.*`, `astro.config.*`, lint configuration, `.claude/`, `.env*`.
  Write what you would change there in your report instead.
- **Commits** — one fix per commit, Conventional Commits (`fix(<module>): what the user sees now`, `test(<module>): …`),
  body = why, last line `Agent: Codex`. Never `--amend` a pushed commit; never `--no-verify`.
- **When `master` moves while you work**, do not merge it in or rebase; say so in the report. Claude brings the branch up
  to date at review.
- **Push** only your own `codex/<slug>` branch, only when the task is done (`git push -u origin codex/<slug>`). Never
  push `master` or any other branch; never `--force`. On the owner's machine push only when the task says so.
- **Review and merge** — Claude reviews every Codex branch (the whole diff against the spec and these rules, the tests
  and checks run again) and only then merges it into `master` with `git merge --no-ff` and pushes. Codex never merges.
  Review comments are fixed with new commits on the same branch.

**Safety — never:**

- Never merge into `master`, rebase or reset shared branches, force anything, delete branches, or use `--no-verify`.
- Never touch another worktree or the main checkout if you were given a worktree (other agents work there).
- Never edit, print or commit `.env*` files, keys, tokens or passwords; never paste their values into logs, reports or
  commit messages. Never run anything against production or a third-party system.
- Never delete data, drop databases you did not create, run `docker system prune`, or stop containers you did not
  start. `prisma migrate reset` / `db push` are forbidden on shared databases.
- Never disable a security control, a test, a lint rule or an architecture check to make something pass.

## 3. Shared machine — other agents run here too

- **Your own test database and Redis index.** Before any server Jest run set
  `DATABASE_URL` = the `server/.env.test` URL with the database renamed to `clinic_system_<you>_test` (must end in
  `_test`) and `REDIS_DB` = an index nobody else uses. Codex on the owner's machine: `clinic_system_codex_test` and
  `REDIS_DB=7` (Claude's sessions use 1, 3, 4, 5, 8 and 9). `tests/setup/env.ts` keeps both. Never use
  `clinic_system_test` while another agent's suite may be running.
- **One test runner at a time on this machine.** Before starting Jest, Vitest, Playwright or a build, check that no
  other runner is active (PowerShell:
  `Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -match 'jest|vitest|playwright' }`)
  and wait if one is. Typechecks and lint are light and may run any time.
- Run **one test file or one `server/tests/<folder>`** at a time (`npx jest <path> --maxWorkers=1 --forceExit`;
  `npx vitest run <file> --maxWorkers=1`). Never the whole suite unless the owner asked for it. With little free memory,
  run a large folder file by file: one Jest process holding a whole folder grows until hooks time out or the heap runs
  out — a failure that disappears when the file runs alone is that, not a product defect (still re-run it to green).
- Never start dev servers on the standard ports (5000, 5173, 5174, 4321) — someone may be using them. On the owner's
  machine Codex starts no servers at all (the dev proxies are fixed to those ports): it proves a screen change with the
  workspace's tests and says "not checked in a browser" in its report. Never stop a process you did not start.
- Never run the whole server suite; Claude runs the full gate at review. On a coworker's own machine with nothing else
  running, the standard set-up of `docs/coworker-setup-guide.md` (its database, ports) is fine.

## 4. How to do a task (every time)

0. Size the task (§0) — big: send the notice and stop. Small: make your branch and run the conflict check (§2).
1. Read the task, the spec section it touches and the code around it. Find the owning module/layer.
2. **Write the failing test first** and run it — see it fail for the reason you expect (keep that output for the report).
3. Make the smallest fix in the owning layer. Match the surrounding code's style, naming, comment density and idiom.
4. Run the test again (green), then the whole folder it lives in, the typecheck and the lint of every workspace you
   touched (`npm run typecheck`, `npm run lint` in `server/`, `client/`, `admin/`, `landing/`, `packages/ui/`).
5. Commit: one fix per commit, Conventional Commits (`fix(module): what the user sees now`), body = why (§2).
6. Report: what changed, the failing-then-passing evidence, what you did **not** verify, anything you think is still
   wrong. Never claim a check passed that you did not run. Use this form, so Claude can review it:

```text
✅ DONE — codex/<slug>, ready for Claude's review (not merged)
Task: [one line]                     Size: small — [S1–S5 hold; task card name if any]
Commits: [sha] [subject] (one line each)
Files: [paths]
Red → green: [test] failed before because [reason]; passes after
Checks run: [each command and its result]
Not verified: [what you could not run or check]
Notes for the owner: [questions, follow-ups, files outside the task you would change]
```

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

**People and memberships (035, spec §6 rules 28–33)** — a person's sign-in (e-mail, password, second factor, lock-out)
lives in `identities`, which the application role cannot read; only `modules/identity/identity.repository.ts` and the auth
repository touch it. A `users` row is one person's membership in one clinic: sessions, tokens, roles, audit and seats
stay per membership, and a session never reaches another membership. Never read `users.password_hash` / `totp_*` /
`recovery_codes` / `mfa_enrolled_at` (stale since 035) — go through the identity. Lock-out keys use the identity id. A
change of password ends every membership's sessions (`revokeIdentity`). No clinic may change the e-mail, password or
factor of a person who also belongs to another clinic. Do not expose `identity_id` in clinic API answers (it would tell
a clinic about the person's other clinics). *Guards: `tests/identity/*`, `tests/migrations/identity-rollback.test.ts`,
`bypass-usage.test.ts`, `rls.test.ts`.*

**Specialty modules (038, spec §27)** — a specialty keeps its data in its own tables (`derm_*`): never add a
specialty column to a core table (patients, encounters, procedures, documents, plans, services, catalogue). Clinical
photographs go only through `documentService.upload` (category `photo`) and are linked by the module's own table; the
photo consent rule (DM6) runs before every upload. A specialty's starter content is seeded only through
`shared/specialty-seeders.ts` (insert-only, idempotent — it runs after the console's assignment, after provisioning and
at every boot); never seed it in a migration. The module gate (`derm.chart`, records) keeps existing records readable
when the specialty is removed. *Guards: `tests/derm/*`, `tests/architecture/modules.test.ts`, `tests/rbac/matrix.test.ts`,
`tests/migrations/derm-grants.test.ts`.*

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

## 6a. Code style — write it the way the file around it is written

There is no formatter; the code is kept consistent by hand. Copy the conventions of the file and folder you are in.

- **Layout** — 2-space indent, single quotes, semicolons, trailing commas where the file has them, lines up to about
  120 characters. Do not re-wrap, re-order imports or re-indent lines you did not change.
- **Names** (spec Appendix A) — tables `snake_case` plural, columns and API JSON fields `snake_case`
  (`organization_id`); variables and functions `camelCase`; types and React components `PascalCase`; constants and
  enum values `UPPER_SNAKE_CASE`; server files `kebab-case` with the module suffix (`invoice.service.ts`); components
  `PascalCase.tsx`; helper files named like their neighbours; a test file named after what it tests (`*.test.ts(x)`).
- **Server modules** — the `<module>.{routes,controller,service,repository,validator,constants}.ts` set; services
  import their repository as `import * as repo from './<module>.repository'`; errors from `shared/errors.ts` factories.
  Put a new function next to its siblings in the owning file instead of making a new file.
- **TypeScript** (strict) — no `any` (use `unknown` and narrow), no `@ts-ignore` / `@ts-expect-error` to quiet an
  error, no type assertions to hide a real mismatch. Reuse the existing types instead of re-declaring a shape.
- **Comments** — as dense as the surrounding code: short, saying *why*, often citing the rule (`spec §12 rule 27`,
  `audit AUD-13`). No commented-out code, no `TODO` (put follow-ups in your report), no `console.*`.
- **React** — function components and hooks; data through `src/api/*` helpers and the existing hooks
  (`usePermissions`, `useReport`, …); no new state library or global store; strings through `t()`.
- **Tests** — server: Jest + Supertest in `server/tests/<area>/`, using the helpers in `server/tests/setup/` (sign-in,
  database, platform, MFA); client: Vitest + Testing Library in `client/src/test/`, using `render.tsx`, `mocks/` and
  `fixtures/`; console: `admin/src/test/`; kit: `packages/ui/test/`. Find elements by role and translated label; never
  wait on timers or sleeps; force race interleavings with spies (§5 Concurrency). Copy the shape of the nearest test.

## 7. Docs that move with code

- Behaviour that the spec does not yet describe → a spec amendment **before** the code (owner's decision).
- A finished user-visible change → a line in `docs/status-report.md` (feature log / hand-off); owner decisions you
  uncover → `docs/todo-later.md`; new commands or folders → `CLAUDE.md` map. **Codex does not edit these files (§2)** —
  put the line you would add in your report and Claude records it at merge.
- New environment variable → `config/env.ts` (validated, with a safe default), `server/.env.example`,
  `deploy/env.production.example` when production needs it, and spec App. B.

## 8. Definition of done (check every item)

- [ ] The task was small (§0) at the start and is still small at the end; the conflict check (§2) was run.
- [ ] A test that failed before the change and passes after it (red output kept for the report).
- [ ] The touched test folder(s) pass; no test was skipped, weakened or deleted to get there.
- [ ] `npm run typecheck` and `npm run lint` clean in every workspace you touched.
- [ ] Architecture tests of the touched workspace pass (`server/tests/architecture`, client/admin `architecture.test.ts`).
- [ ] New strings in both languages; new routes in the matrices; new tables with row-level security; new events in the
      catalogue; new env vars documented.
- [ ] One Conventional Commit per fix on your `codex/<slug>` branch — never merged by you, pushed only as §2 allows.
- [ ] No file from the "never edits" list in §2 changed; nothing outside the task changed.
- [ ] The report in the §4 form: what changed, evidence, what was not verified, open questions.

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
- Two agents changing the same file on two branches, or two test runs sharing one database or Redis index — merge
  conflicts and tests that wipe each other's data. Run the conflict check; keep your own database and index.
- Starting a big change "just to see" and leaving it half done — size the task first (§0).
