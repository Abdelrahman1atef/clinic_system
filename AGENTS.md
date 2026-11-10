# AGENTS.md — rules for AI coding agents (Codex and any other agent)

Codex maintains this repository from 2026-10-23 on (features 001–064 are built and merged, except 062, in progress; `specs/README.md` has the list). These rules apply to every
change, however small. When in doubt the documents win, in this order:

1. `docs/mvp-specification-v1.md` — **the product spec, the source of truth** (index in `CLAUDE.md`).
2. `.specify/memory/constitution.md` — the non-negotiable principles and the Constitution Check.
3. This file, then `docs/rules.md` (coding standards).

Where things live: **`docs/agents/codebase-map.md`**. Step-by-step checklists (a table, a permission, a route, a job,
an environment variable, a kit component): **`docs/agents/recipes.md`**. Per-feature detail: the `# NNN` blocks of
`CLAUDE.md` and `specs/NNN-*/plan.md`. What only the owner does: `docs/owner-actions.md`, `docs/todo-later.md`.
What you could not finish: **`docs/agents/claude-queue.md`** (§0a — Claude takes it over).
Most rules below name the **test that fails** when they are broken. Run it; never weaken or skip it.

---

## 0. Size the task first — three lanes

Decide the lane from the **whole goal** before you change a file. When unsure, take the higher lane.

**Lane 1 — Direct.** All of these hold: **S1** one clear goal whose cause or place you can find in a few minutes;
**S2** one module or one screen (plus its tests and `en`/`ar` keys); **S3** about 5 files / 150 lines of source at
most; **S4** an existing pattern; **S5** the spec already allows the result (the code is made to match the spec, or a
screen does the same job in fewer steps without changing *what* the spec says). Typical: a wrong translation or label,
a layout or token fix, a small flow shortcut on one screen, a bug with a clear cause in one module, a missing test.
→ Branch `codex/<slug>`, test first, the gate of the touched workspaces (§3), merge (§2).

**Lane 2 — Planned (Spec Kit).** Work the spec already describes, or the owner asked for in writing, that touches no
Lane 3 item: several modules or screens; a new route, screen, job or CLI inside an existing spec section; an additive
migration (a new table with row-level security and its tenant-tables class, a nullable column, an index); a
permission pair the §20 matrix already lists; a refactor inside one workspace; a patch or minor bump of a *dev*
dependency. → Branch `NNN-short-name` with the Spec Kit flow (§4), the full local gate (§3), docs (§7), merge (§2).

**Lane 3 — Owner first.** Stop and send the notice below; start only after the owner writes "go" for this task. Merge
when the feature is done and its full gate is green. Owner rule 2026-10-31: "don't wait my word for merge if the feature done
and test green merge direct". Before merging, the planner session checks the report against the code.

- **H1** new or changed behaviour — a spec, constitution or §20 amendment (new rule, status, field, permission, screen);
- **H2** sign-in, sessions, cookies, JWT, second factor, passkeys, identities and memberships, the Owner rules, the
  platform realm;
- **H3** row-level security policies, the bypass client and its allow-list, the RLS exempt list, support sessions;
- **H4** money and legal records — clinic billing math, `shared/money.ts`, `billing-math.ts`, numbering, VAT,
  subscription math, the payment gateway, e-invoicing, invoice attribution;
- **H5** data loss — a destructive migration, a data step that changes existing rows, export, deletion, retention;
- **H6** security controls — CSP, CORS, Caddy, rate limits, webhook signatures, proof of work, uploads and downloads,
  secret sealing, logging and redaction, the audit trail, the outbound address guard;
- **H7** runtime dependencies or major upgrades, CI, Docker, `deploy/`, backups, production, real third-party
  services, secrets, a new environment variable that is a secret or a security switch;
- **H8** any open item in `docs/todo-later.md` or `docs/owner-actions.md`.

```text
⛔ OWNER FIRST — Lane 3 (AGENTS.md §0). Not started.
Task: [one line]
Why: [the H-rules it hits, e.g. "H1 a new status; H4 billing math"]
What I read: [files or spec sections] — no file was changed.
Proposal: [the smallest design that would do it, and which spec sections it amends]
Next step: the owner answers "go" (with any decision), then I build it as a Lane 2 feature.
```

- **A task that changes lane while you work** (you find a migration, a permission, money, a sixth file, a test you
  cannot explain): stop, keep the change uncommitted, re-size it. Lane 1 → 2: write the spec. → 3: send the notice
  with `Found while working: [what]`. Never split a Lane 3 task into Lane 1 pieces yourself.
- **Unclear work** — the task is vague, needs a product decision, or the spec and the code disagree: ask, or send the
  notice. Never guess behaviour.

## 0a. Blocked? Hand the task to Claude — never leave it half done (owner, 2026-10-23)

When you cannot finish a task — a Lane 3 rule or the owner's "go" is needed, the task outgrew its lane, a tool /
permission / sandbox / network limit stopped you, the gate fails for a cause outside the task, or you run out of time
or context — **stop and write it down for Claude**:

1. Leave no half-done work on `master`: commit what you have to your own branch (`codex/<slug>`, pushed) or leave it
   uncommitted and say so. Never merge a partial task.
2. Add an entry under *Open* in **`docs/agents/claude-queue.md`** (its template): the owner's request **verbatim**,
   the lane and the exact reason, what you did, where you stopped (branch, last commit, the failing command and its
   first error line), the next steps, and every command you could not run.
3. A command only the owner may run (production, real accounts, secrets, money, legal) also goes in
   `docs/owner-actions.md`, as before.
4. Commit the queue entry on its own (`docs(agents): queue <task> for Claude`) and push it to `master` — a docs-only
   commit needs no gate — and tell the owner in one line: *"Blocked: <reason>. Queued for Claude in
   docs/agents/claude-queue.md."*

Claude reads the queue at the start of every session and finishes the open entries in order. The queue is also the
owner's review gate: its status table shows every open task, and a finished entry moves, with the commit that closed it,
to `docs/agents/claude-queue-done.md` (owner, 2026-11-09).

## 1. Scope

- Do the task you were given. No unrelated refactors, renames or reformatting.
- **The spec decides behaviour.** A bug fix makes the code match the spec; anything the spec does not describe is H1.
- If a file or test outside your task needs a change, say so in the report.

## 2. Git and merging

- One task = one branch from the latest `origin/master` (`git fetch origin`, `git switch -c <branch> origin/master`):
  `codex/<slug>` (Lane 1), `NNN-short-name` (Lane 2 — the next free number in `specs/`), `bugfix/<slug>`.
- **Conflict check before the first edit**: `git branch -r --no-merged origin/master`; for each open branch
  `git diff --stat origin/master...origin/<branch>` — if a file you need is changing there, finish that branch first
  or wait for it.
- **Commits** — small Conventional Commits (`fix(<module>): what the user sees now`, `feat(NNN): …`, `test(…)`,
  `docs(…)`), body = why, last line `Agent: Codex`. Never `--amend` a pushed commit, never `--no-verify`.
- **Merge (Lanes 1–2)** — when the gate (§3) is green and recorded: bring the branch up to date
  (`git merge origin/master` into the branch, re-run what the merge touched), then
  `git switch master && git merge --no-ff <branch>`, push `master` and the branch. No pull requests (owner decision
  2026-09-21). **Lane 3** merges the same way once its gate is green and the planner has checked the report (owner rule
  2026-10-31); the owner's "merge" is no longer needed.
- **After every pull or merge**: `npm ci` at the root and in `server/` if a lock file changed, `npx prisma generate` in
  `server/` if `schema.prisma` changed (a stale client fails every suite with TS7053), `npm run prisma:deploy` on your
  development database if a migration was added.

**Never**: force-push, rebase or reset `master`, delete other branches, `--no-verify`; edit, print or commit `.env*`,
keys, tokens or passwords; run anything against production or a third-party system; delete data or drop a database you
did not create; `docker system prune`; `prisma migrate reset` / `db push` on a shared database; disable a security
control, test, lint rule or architecture check to make something pass.

## 3. The local gate (CI is switched off — this is the only gate)

**Your own test database, Redis index and upload folder** before any server Jest run:
`DATABASE_URL` = the `server/.env.test` URL with the database renamed `clinic_system_codex_test` (it must end in
`_test`), `REDIS_DB=7`, `TEST_UPLOAD_DIR` = a folder of your own (e.g. `%TEMP%\clinic-codex-uploads`) — the global setup
empties it. The global setup also creates/migrates your database and gives the **cluster-wide** roles `clinic_app` /
`clinic_bypass` **one** password, `TEST_DB_ROLE_PASSWORD` (default `clinic_test`): when a development API runs on the
same database server, give both development roles that same password (`DB_APP_PASSWORD` = `DB_BYPASS_PASSWORD` in
`server/.env`) and run the tests with `TEST_DB_ROLE_PASSWORD` set to it — otherwise that API's new connections fail.

**One test process on the machine at a time** (check: `Get-CimInstance Win32_Process | Where-Object { $_.Name -eq
'node.exe' -and $_.CommandLine -match 'jest|vitest|playwright' }`). Never wrap Jest in `timeout`; a killed run can leave
its jest/bash behind — find and stop only your own.

**Test window (owner schedule 2026-11-01).** Sunday to Thursday, 09:00–18:00 Cairo time, the owner works in Android Studio and
needs the memory. In those hours **run nothing heavy**: no jest, vitest, tsc, build, Playwright, browser walk or dev server.
Coding, reviewing, docs and git are fine. Do not start a new test file after 08:45 on those days. The window opens again at
18:00, and Friday and Saturday are open all day. Batch scripts check before each file and wait while it is closed:
`closed() { d=$(date +%u); t=$((10#$(date +%H%M))); { [ "$d" = 7 ] || [ "$d" -le 4 ]; } && [ "$t" -ge 845 ] && [ "$t" -lt 1800 ]; }`
then `while closed; do sleep 300; done`.

| Workspace | Gate |
|---|---|
| `server/` | `npm run typecheck`, `npm run lint`; Jest per folder `node --max-old-space-size=3072 node_modules/jest/bin/jest.js --maxWorkers=1 --forceExit tests/<folder>` — heavy folders (billing, reports, workspace, architecture, cli, migrations, platform, communication) one file per process; never `npm test` (the whole suite in one process). A failure that disappears when the file runs alone is memory, not a defect — re-run it alone to green. |
| `client/` | `npm run typecheck`, `npm run lint`, `npx vitest run --maxWorkers=1 --shard=k/4` (k = 1…4), then `npm run build:check` (bundle budget). |
| `admin/` | `npm run typecheck`, `npm run lint`, `npx vitest run`, `npm run build:check`. |
| `landing/` | `npm run typecheck`, `npm run lint`, `npx vitest run`, `npm run build` (claims + JS budget). |
| `packages/ui` | `npm run typecheck`, `npm run lint`, `npx vitest run`. |
| migrations | `node scripts/check-migration-safety.mjs` in `server/`, `tests/architecture/{rls,tenant-tables,migrations,migration-safety,naming}.test.ts`, `tests/migrations/`. |

Lane 1 runs the gate of the workspaces it touched and the test folders of the module; Lane 2 runs every row above that
its diff touches, all server folders its feature reaches, and records the numbers in the feature's `quickstart.md` and
its `docs/agents/claude-queue-done.md` entry (the status report was archived 2026-11-10). **Browser checks**: run the dev servers only on a machine where nobody else uses the ports
(5000, 5173, 5174, 4321); the API must connect as `clinic_app` (as the database owner row-level security is off and
hides bugs); otherwise write "not checked in a browser" in the report.

## 4. How to do a task

- **Lane 1** — read the spec section and the code around it; write the failing test first and see it fail; make the
  smallest fix in the owning layer; gate; commit; merge.
- **Lane 2** — Spec Kit is installed for Claude (`.claude/skills/speckit-*`); follow the same steps by hand:
  `specs/NNN-short-name/spec.md` (user stories, functional requirements citing the spec §§ and `phases.md` items,
  success criteria) → `plan.md` (with the Constitution Check of `.specify/memory/constitution.md`) → `tasks.md`
  (Setup → Tests first, run red → Build server → Build client → Polish, each task `- [ ] T001 …` with file paths) →
  check spec / plan / tasks agree → implement, ticking tasks `[X]` → gate → docs (§7) → merge. The skills'
  `SKILL.md` files and `.specify/templates/` show the exact shapes; `.specify/scripts/powershell/*.ps1` find paths.
- **Report** (every lane, in the chat and the commit body for Lane 1):

```text
✅ DONE — <branch> (merged | waiting for the owner)   Lane: 1 | 2 | 3
Task: [one line]
Commits: [sha] [subject]
Red → green: [test] failed before because [reason]; passes after
Gate: [each command and its result / numbers]
Not verified: [what you could not run or check]
Notes for the owner: [decisions, follow-ups, todo-later items added]
```

## 5. Server rules (`server/`)

**Layers** — `routes → validator → controller → service → repository`; Prisma only in `*.repository.ts`; controllers
hold no logic. Every module has the five files. *Guard: `layering.test.ts`.*

**Responses** — only through `utils/response.ts`; validator messages are `msg('<key>', field)`; errors are `AppError`
/ `shared/errors.ts` factories with a translation key. *Guard: `envelope.test.ts`.*

**Routers** — `Router({ caseSensitive: true })` (with `mergeParams` when nested). *Guard: `routing.test.ts`.*

**Access control** — every route behind `authenticate` and `requirePermission*` with the §20 pair; scopes (own /
summary / financial) in the service; new routes in `tests/rbac/matrix.test.ts` and `auth-matrix.test.ts`; platform
routes in `tests/platform/routes.fixture.ts`. Recipe: `docs/agents/recipes.md`.

**Owner rules (§6 rule 26)** — only an Owner changes another Owner's e-mail, password, status, deletion or factor;
`subscription`, `support_access`, `tenant_data` belong to the Owner role (`OWNER_ONLY_RESOURCES`, mirrored in
`client/src/pages/AdminRoles.tsx`). E-mails stored and compared in lower case.

**Audit trail** — writes recorded by `middleware/audit.middleware.ts` from `modules/audit/audit.registry.ts`; a new
write route needs its entry (or `selfAudited`), a sensitive read its `readSubs`; a change made outside a request
(a hook, a job) records its own entry with `auditService.record`.

**Tenancy** — every repository function scopes by the organisation; every clinic table has `organization_id` and a
forced row-level-security policy; `bypassDb` only from its allow-list; never `$transaction([...])`; cache keys only via
`cacheKey(orgId, …)`; every table classified in `shared/tenant-tables.ts`; `deleted` is a terminal organisation status.
*Guards: `tenant-scope`, `rls`, `bypass-usage`, `no-array-transaction`, `tenant-tables`, `security` tests.*

**People and memberships (035)** — sign-in lives in `identities` (unreadable by the app role; only the identity and
auth repositories touch it); a `users` row is one membership; never read the stale `users.password_hash` / `totp_*`;
a password change ends every membership's sessions; no clinic changes the sign-in of a person who belongs to another
clinic; never expose `identity_id` in clinic answers. A staff row is inserted through the `users_identity_fill` trigger,
which creates the person *before* the row's own conflict check — never use Prisma's native upsert on `users`
(look the membership up, then update or create).

**Specialty modules (038)** — own tables only; photographs only through `documentService.upload`; starter content only
through `shared/specialty-seeders.ts`; the module gate keeps records readable when the specialty is removed.

**Front desk (037)** — one live check-in invoice per appointment (partial unique index on `invoices.appointment_id`);
the visit's completion invoice leaves the consultation out when a check-in invoice exists; a discount needs
`invoices:discount` and respects `organizations.max_discount_pct`; an insurance coverage needs the patient's ID number
and type; income and reports attribute an invoice to the visit's, else the plan's, else the appointment's doctor
(`shared/attribution.ts`).

**Clinic addresses (034)** — the host never grants access; hand-over on a foreign address; `isAllowedOrigin`,
`shared/tenant-hosts.ts` (`invalidateHosts()` after a change), `shared/app-url.ts`; DNS through the
`tenant-domain.dns.ts` seam; `/internal/*` only for the proxy.

**Transactions and concurrency** — inside `$transaction(async (tx) => …)` every query uses `tx`. Status changes and
edits write conditionally on what was read (`updateMany({ where: { id, status } })`, 0 rows → 409 `stale_update`);
a "consume once" in Redis marks its follow-up state in the same atomic step (a Lua script — `auth.repository`
`consumeRefreshToken`); bookings take the provider-day lock; billing runs under `withLock`; gateway calls carry
idempotency keys. Test races with forced interleavings (`jest.spyOn`) or `Promise.all` of real requests, never timing.

**Money** — decimal strings through `shared/money.ts` / `billing-math.ts` (mirrored in the client, parity fixtures);
platform billing in integer halalas (`subscription-math.ts`); never floats; corrections are credit notes.

**Time** — the clinic's local day (`shared/time.ts`, report `localDay`); never `toISOString().slice(0, 10)`.

**Security** — tagged-template SQL only; pinned JWT algorithms; client address via `shared/request-meta.ts`; cheap
routes behind `rateLimit` with a `RATE_LIMIT_*` default; uploads typed by content; downloads through `fileResponse`;
secrets sealed (`shared/secret-box.ts`); production refusals in `config/env.ts` never relaxed. *Guard: `security.test.ts`.*

**Logging** — `config/logger.ts` / `logEvent` only, literal messages, never bodies, tokens, phones, IDs or clinical
text; new events in `shared/log/events.ts`; no `console.*`. *Guard: `logging.test.ts`.*

**Language** — every user-facing string is a `req.t()` key in `src/config/locales/en` **and** `ar`.

**Jobs, CLIs, scripts** — each unit of work in `runAsOrganization`; jobs skip clinics that are not active; seed / demo
/ perf scripts call `assertNotProduction` and end their process (queues keep it alive — disconnect Redis and exit);
daily duties are `registerLifecycleStep` steps, independent and idempotent.

## 6. Clinic app, console and public site

- **Kit only** — no raw `<input>`, `<select>`, `<textarea>`, `<button>`; shared UI goes into `packages/ui` with tests.
  Every kit `Input` / `Select` / `Textarea` gets a `name` (its label is linked through it) or an `aria-label` from `t()`.
- **Tokens only** — no hex/rgb, palette classes or arbitrary colours/radii/shadows; logical utilities (`ms-`, `pe-`);
  both themes readable. `cn()` does not merge conflicting classes — hide a kit button responsively through a wrapper.
- **Layout** — test 390 px and 1366 px. A responsive grid always has a base column (`grid grid-cols-1 md:grid-cols-2`
  — `grid-cols-1` is `minmax(0,1fr)`, so content cannot stretch it past the screen); a filter row puts each select in
  a `FilterBarItem`; table cells that must not break (numbers, dates) get `whitespace-nowrap`; `max-w-[…]` on a chip
  also caps it at `100%`. Toasts sit bottom-end — do not put a primary action under them.
- **Language** — every visible string and `aria-label` through `t()`, each key in `en` and `ar`; user-typed text gets
  `dir="auto"`; dates through `dateLocale()`. *Guards: `locales.test.ts`, `checkLocaleParity`, `checkKitKeys`.*
- **API** — axios only in `src/api/client.ts`; the access token in memory only; nothing about the session in browser
  storage; every refresh goes through the cross-tab lock (`withLock`).
- **Routes** — a new page is a lazy route with `RequirePermission`; unknown addresses show the not-found page.
- **Permissions in the UI** — show an action only when the user can do it; gate specialty screens on `hasModule`.
- **Accessibility** — labels, kit `Modal` dialogs, keyboard, never colour alone.
- **Fewer steps (`docs/rules.md` §6a)** — a one- or two-click way in; never drop what the user typed.
- **Mirrors** — rule files mirrored with the server change together and keep their fixtures green.
- **Public site** — no claim the product cannot back (`check-claims.mjs`); JS budget (`check-budget.mjs`).

## 6a. Code style — write it the way the file around it is written

- 2-space indent, single quotes, semicolons, lines up to ~120 characters; do not re-wrap or re-order lines you did not
  change.
- Names (spec Appendix A): tables `snake_case` plural, API fields `snake_case`, variables `camelCase`, types and
  components `PascalCase`, constants `UPPER_SNAKE_CASE`, server files `<module>.<role>.ts`, components `PascalCase.tsx`.
- TypeScript strict: no `any`, no `@ts-ignore`, no assertions that hide a mismatch; reuse existing types.
- Comments as dense as the code around them, saying *why* and citing the rule (`039 (MVP v1.35 §8 rule 22)`); no
  commented-out code, no `TODO`, no `console.*`.
- React: function components and hooks, data through `src/api/*`, no new global store.
- Tests: server Jest + Supertest with `server/tests/setup/` helpers; client Vitest + Testing Library with
  `render.tsx`, `mocks/`, `fixtures/`; find elements by role and translated label; copy the nearest test.

## 7. Docs that move with code

- Behaviour change → the MVP spec amendment first (new *Document Version* entry, the § rules, §20) — Lane 3 approval.
- A feature (Lane 2) → `specs/NNN-*`, `phases.md` item, `specs/README.md` row, `docs/agents/claude-queue-done.md` entry with the merge commit
  + hand-off (gate numbers), `docs/todo-later.md` for owner decisions, a `# NNN` block in `CLAUDE.md`, the user stories
  EN + AR, Help topics, runbooks in `docs/operations/` when operators are concerned.
- New rules or lessons that bind every agent → this file (keep it under 30 KB — Codex loads at most 32 KiB; move
  detail into `docs/agents/`).
- New environment variable → `config/env.ts`, `server/.env.example`, `deploy/env.production.example`, spec App. B.

## 8. Definition of done

- [ ] The lane was decided first and still holds; the conflict check was run.
- [ ] A test failed before the change and passes after it.
- [ ] The gate of §3 for the lane is green and recorded; nothing skipped, weakened or deleted.
- [ ] Strings in both languages; routes in the matrices; tables with row-level security and a tenant-tables class;
      events in the catalogue; env vars documented; stories and docs updated (§7).
- [ ] Merged with `--no-ff` and pushed (Lanes 1–2), or waiting for the owner (Lane 3); the report sent.

## 9. Mistakes this codebase has already paid for (do not repeat)

- Matching paths case-insensitively in one layer and exactly in another.
- Reading a status, then writing without a condition; consuming a token and marking it later (two tabs signed out).
- Calling `prisma` inside a transaction; numbering a document before locking its row.
- Prisma native upsert on `users` (the identity trigger fires before the conflict check).
- A creation path that skips part of provisioning — every path must equal the console's `provisionTenant`.
- Asking for a value and dropping it; offering what the API refuses; raw keys on screen; labels missing in Arabic.
- Fixtures that hide production behaviour; a demo clinic whose data hides a feature (fees 0, no branch phone).
- `toISOString()` for a clinic day, floats for money, the browser locale for dates.
- A stale Prisma client after a merge; tests giving the shared roles another password under a running development API;
  walking the app as the database owner (row-level security off).
- Two runners on one database or Redis index; a reaped background run still running — find it before re-running.
- Stopping a background `npx tsx src/server.ts` shell on Windows can leave its `node` child on port 5000 serving the old
  code (a merged feature looked broken). After a stop, `netstat -ano | grep ":5000 .*LISTEN"` must be empty before the
  restart; stop leftover `node` processes by command line.
- Paying `Math.round(balance)`: a VAT balance ends in .50 and the rounded-up amount is refused — pay the balance itself.
- Grids without a base column, bare selects in a filter row, a chip wider than the screen, `hidden` beaten by a
  component's own `inline-flex`, no catch-all route (a blank page for an unknown address).
- Starting a big change "just to see" — size it first (§0).
