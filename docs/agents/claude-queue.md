# Claude queue — the owner's review gate

**What this file is (owner, 2026-11-09):** the one place to see every task that is not finished yet, what state it is in, and
what is left. When a task is finished, its entry moves, with the commit that finished it, to
[`claude-queue-done.md`](claude-queue-done.md) and is removed from here. So everything below is still open.

Codex, Claude or the owner may add a task (AGENTS.md §0a: a blocked agent writes one here and stops). Claude reads this file at
the start of every session and works the open tasks in order. The day-to-day order of branches and test runs is in
[`current-plan.md`](current-plan.md).

**Blocked** means any of: a Lane 3 rule (H1–H8) or the owner's "go" is needed; the task outgrew its lane while working; a
tool, permission, sandbox or network limit stopped the work; the local gate fails and the cause is outside the task; the
spec and the code disagree; the agent ran out of time or context.

## Status at a glance (updated 2026-11-24)

Nothing merges before its tests pass. Tests may run at any hour (owner, 2026-11-23: the test window is removed).

| # | Task | Status | Done so far | Left |
|---|---|---|---|---|
| 4 | Development/staging database snapshot seeder and managed-Postgres role inheritance | **Blocked — Lane 3 owner go required** | Read-only sizing and conflict check completed; no implementation started | Owner says "go", then planned feature, regression tests, full applicable gate, docs and review before merge |
| 3 | Audit fixes, Waves 2 and 3 (finish plan phases 1–6) | **Engineering done — waiting for the owner's walk** | Phases 1–5 merged; the small build batch (2026-11-09); OPS-09 measured (2026-11-09); the Phase 6 automated retest passed (2026-11-10); the audit leftovers found by the coverage check merged (2026-11-11, `860a0334`, see claude-queue-done) | **Only the owner's browser walk, 12–15 November** (`docs/operations/phase6-retest.md`, walk list at the top). Then this task moves to claude-queue-done. The 50-user load check waits for the production server (go-live row D8) |

## Open tasks (details)

### [ ] 2026-11-24 — Development/staging database snapshot seeder and managed-Postgres role inheritance
- **Asked by the owner (verbatim):**

```text
Task: a "database snapshot" seeder — export the whole local development database into a file, and load that file into\
another empty, migrated database (the Render dev stack, docs/operations/render-vercel-dev.md). Follow AGENTS.md (lanes,\
local gate, commit rules). Development/staging only.\
\
1\. Export: server/src/cli/db-snapshot.ts export --out \<file> (+ npm script db:snapshot:export).\
&#x20;  \- Connect with DATABASE_MIGRATION_URL (owner; it must see every clinic through clinic_rls_bypass).\
&#x20;  \- Every table in prisma/schema.prisma except \_prisma_migrations, as gzipped JSON lines per table (or one tar.gz:\
&#x20;    manifest.json with row counts + schema migration name, then \<table>.jsonl). Keep UUIDs, timestamps, enums,\
&#x20;    decimals exactly (numeric as strings, bytea as base64).\
&#x20;  \- Options: --skip-audit (audit_logs, platform_audit_logs), --skip-events (site_events, lead_events),\
&#x20;    \--files (copy UPLOAD_DIR objects referenced by documents into the archive).\
&#x20;  \- Refuse APP_ENV=production. Default output under a gitignored folder (server/.snapshots/); print row counts.\
\
2\. Import: db-snapshot.ts import --file \<file> [--reset] (+ npm script db:snapshot:import).\
&#x20;  \- Target must have the same latest migration as the manifest (else refuse, say which).\
&#x20;  \- Refuse a target that already has organizations unless --reset; --reset empties every table children-first\
&#x20;    (reuse shared/tenant-tables.ts deletionOrder and extend it to the platform tables). Note: audit_logs has an\
&#x20;    immutable trigger (no UPDATE/DELETE) — --reset needs TRUNCATE as the owner, or refuse with a clear message.\
&#x20;  \- Insert parents-first (reverse of deletionOrder), in batches (multi-row INSERT, \~500 rows), NO long interactive\
&#x20;    transactions: it must work from a developer PC over the internet (100 ms per query; Prisma interactive transactions\
&#x20;    time out after 5 s). Triggers stay on (users_identity_fill, the organization_id fill triggers, audit immutability)\
&#x20;    — insert identities before users so identity_id is set.\
&#x20;  \- Sealed columns (shared/secret-box.ts: channel credentials, TOTP secrets): carry them only if the target uses the\
&#x20;    same master key (development key on both); otherwise clear them and print which accounts must set up their\
&#x20;    second factor again. Never print secrets or password hashes.\
&#x20;  \- Redis: the importer must not need Redis (Render's free Key Value refuses outside connections) — no audit queue,\
&#x20;    no cache calls; at the end print "restart the API to clear caches".\
&#x20;  \- After import: compare row counts per table with the manifest (like cli/verify-restore.ts), then run the\
&#x20;    rls-check logic and print the result.\
\
3\. Fix db-roles for managed Postgres 16+: src/cli/db-roles.ts / prisma/roles.sql must grant clinic_rls_bypass to\
&#x20;  the migration owner WITH INHERIT TRUE (Render showed pg_auth_members.inherit_option = false for the owner, so\
&#x20;  pg_has_role(owner,'clinic_rls_bypass','USAGE') was false and migration data steps would not see clinic rows).\
&#x20;  Add a test.\
\
4\. Tests (tests/cli/db-snapshot.test.ts): export → import into a fresh database → identical row counts; refusal on\
&#x20;  production, on a migration mismatch, on a non-empty target without --reset; sealed fields cleared when keys differ.\
\
5\. Docs: docs/operations/render-vercel-dev.md — a "Load data" step with the two commands; say the snapshot file may\
&#x20;  hold real people's data and must never be committed unless the owner confirms it is fictional
```

- **Lane / why blocked:** Lane 3: H2 identities and second factors; H3 RLS bypass grants; H5 database export and destructive reset; H6 sealed secrets and immutable audit records. AGENTS.md §0 requires the owner's explicit "go" before implementation; none has been received in this chat.
- **What was done:** read AGENTS.md, constitution, product spec §24 P24/P57–P59, docs/rules.md, Render runbook, db-roles.ts, roles.sql and the queue. Sizing only; no application code, schema, tests or data changed. Fetched origin and checked every open remote branch: only `origin/ali/clinic-group-scheduling` is unmerged, and its README does not overlap this queue entry. Clean master fast-forwarded from `4cb6be80` to `fa1d6e0d`; no lockfile or schema changes.
- **Where it stopped:** `master` at `fa1d6e0d` before this standalone queue commit. No feature branch created. Initial `git fetch origin` failed with `error: cannot open '.git/FETCH_HEAD': Permission denied`; the approved retry succeeded. Implementation is waiting for Lane 3 approval, not a tooling failure.
- **Next steps for Claude:** receive owner "go"; refresh origin and conflict check; select the next feature number; write the spec amendment (development/staging owner snapshot exception and sealed-field rules), spec/plan/tasks and Constitution Check. Add failing snapshot and PG16 inheritance tests first; implement the requested CLI with migration/production checks, lossless types, optional objects, trigger-safe ordering, batched inserts, owner reset and no Redis; run applicable local gate; update feature docs and Render "Load data" instructions; planner checks the report against code; merge and push only after the green gate. Move this entry to claude-queue-done when finished. Do not run against Render or another real third-party system without separate authorization.
- **Commands it could not run:** no implementation commands attempted because Lane 3 approval is pending. Required future checks: `npm run typecheck` and `npm run lint` in `server/`; one server Jest process at a time with `node --max-old-space-size=3072 node_modules/jest/bin/jest.js --maxWorkers=1 --forceExit tests/cli/db-snapshot.test.ts`, each other affected CLI test file separately, and affected architecture/security tests, on the isolated Codex test database, Redis index 7 and owned upload folder per AGENTS.md §3. Determine the final complete gate from the approved plan and diff. No remote import/reset command is authorized or scheduled here.

### [ ] 2026-10-31 — Audit fixes, Waves 2 and 3, high priority (packages A–F of `docs/audits/2026-10-25-production-readiness/16-status-2026-10-31.md`)
- **Asked by the owner (verbatim):** "i ok with all", then "this notic must be fix and finishe the is high periotity" (2026-10-31).
- **Lane / why blocked:** package A (money) is Lane 3 H4 — 64 merges each part after its green gate and check (owner rule 2026-10-31: merge as soon as the feature is done and its gate is green, after the planner checks the report). Packages B–F are Lane 2
  unless a part needs a spec amendment (H1), which is flagged. Items that depend on an owner decision (listed at the end of
  `16-status-2026-10-31.md`) wait for the owner's answer; everything else can start.
- **What was done:** the status of all 171 findings was re-checked in the code. `16-status-2026-10-31.md` lists what is fixed,
  partial, owner-only and open, plus ten bugs found outside the register.
- **Where it stopped (2026-11-11):** every engineering part is merged (phases 1–6, the automated retest and the audit leftovers;
  details in `16-status-2026-10-31.md` and `claude-queue-done.md`). What is left is the owner's browser walk, 12–15 November.
  Fixes the walk finds are built by the two lanes and merged when green; then this entry moves to claude-queue-done.
- **Plan it followed:**
  - **Approved plan (owner, 2026-10-31):** `docs/audits/2026-10-25-production-readiness/17-finish-plan-2026-10-31.md`.
    Decisions D1–D24 there replace the open questions.
  - **Phases:**
    - Phase 1: 98 does A (money, before 058), 6f does B (security) after the F0 bundle headroom.
    - Phase 2: 98 does 058, 6f does D (ops).
    - Phase 3: 98 does C (clinical), 6f does E (messaging).
    - Phase 4: 98 builds the clinic ZATCA e-invoicing feature (Spec Kit, Lane 3), 6f does F (tests, e2e).
    - Phase 5: the larger items and DOC-02.
    - Phase 6: the retest gate and the six-pass re-check.
  - **Way of working:** one small branch per package part (`bugfix/audit-<pkg>-<slug>`). Each fix gets a regression test that
    fails before the fix, and names its finding IDs in the commit. Tick the IDs in `16-status-2026-10-31.md` when merged.
- **Commands it could not run:** none yet.

## Entry template (for new tasks; not a task)

```markdown
### [ ] YYYY-MM-DD — <task in one line>
- **Asked by the owner (verbatim):** "<the request as written>"
- **Lane / why blocked:** <lane; the rule or limit that stopped it, e.g. "Lane 3 H4 billing math" or "sandbox: no Docker">
- **What was done:** <files read or changed; tests written; findings>
- **Where it stopped:** <branch `codex/<slug>` or "nothing committed"; last commit; failing command and its first error line>
- **Next steps for Claude:** <what is left, in order; decisions the owner already gave>
- **Commands it could not run:** <exact commands, e.g. `cd server; npm test -- tests/billing` — also listed in docs/owner-actions.md when only the owner may run them>
```
