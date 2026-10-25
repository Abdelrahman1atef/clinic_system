# Documentation coverage — GROUP = ROOT (audit HEAD 75bdd10, branch 042-production-readiness-audit, 2026-10-25)

Method: every listed file was read completely (51 of 51; CLAUDE.md was read from the session-start copy, which `git status` shows unmodified, and re-checked by line with Grep). Read-only: no repository file edited, no build/test/network. Source-of-truth precedence applied: code and migrations at HEAD, then MVP spec v1.40 (`docs/mvp-specification-v1.md:3`), then runbooks, then older docs.

Evidence shorthand: "merged" = merge commits on master (4f8613c 027; 82a8b8a/bb3f7de/01101ef 040/039; 5f46c5b 041).

## File coverage — ROOT

| Path | Area | Last commit | Class | Code-verifiable | Tests referenced | Notes |
|---|---|---|---|---|---|---|
| .claude/skills/speckit-agent-context-update/SKILL.md | tooling skill (Spec Kit 1.0.8) | a19f2d6 2026-09-20 | CURRENT | n/a | none (scripts it names exist under .specify/extensions/agent-context/scripts/{bash,powershell,python}) | Output is the managed block CLAUDE.md:729-733 (currently stale, see DOC-ROOT-02). |
| .claude/skills/speckit-analyze/SKILL.md | tooling skill | a19f2d6 2026-09-20 | CURRENT | n/a | none | Needs .specify/scripts/powershell/check-prerequisites.ps1 (exists). Read-only by design. |
| .claude/skills/speckit-checklist/SKILL.md | tooling skill | a19f2d6 2026-09-20 | CURRENT | n/a | none | Uses .specify/templates/checklist-template.md (exists). |
| .claude/skills/speckit-clarify/SKILL.md | tooling skill | a19f2d6 2026-09-20 | CURRENT | n/a | none | Generic; project-specific "auto-pick after web research" rule lives only in the owner's memory, not in this file. |
| .claude/skills/speckit-constitution/SKILL.md | tooling skill | a19f2d6 2026-09-20 | CURRENT | n/a | none | Uses resolve-template.ps1 (exists). Output must not leave the Sync Impact Report comment in constitution.md (it does not). |
| .claude/skills/speckit-converge/SKILL.md | tooling skill | a19f2d6 2026-09-20 | CURRENT | n/a | none | Installed but not in the CLAUDE.md / rules.md §10 workflow list (optional extra step). |
| .claude/skills/speckit-git-commit/SKILL.md | tooling skill (git extension) | a19f2d6 2026-09-20 | CURRENT | n/a | none | Runs `git add .`; harmless today because every auto_commit key is false in .specify/extensions/git/git-config.yml, but an untracked 2.3 MB `clinic_system.rar` sits at the repo root (DOC-ROOT-25). |
| .claude/skills/speckit-git-feature/SKILL.md | tooling skill (git extension) | a19f2d6 2026-09-20 | CURRENT | n/a | none | Creates `NNN-short-name`; consistent with init-options.json `feature_numbering: sequential` and rules.md §9. |
| .claude/skills/speckit-git-initialize/SKILL.md | tooling skill (git extension) | a19f2d6 2026-09-20 | CURRENT | n/a | none | Registered as a mandatory `before_constitution` hook in .specify/extensions.yml; skips when a repo exists. |
| .claude/skills/speckit-git-remote/SKILL.md | tooling skill (git extension) | a19f2d6 2026-09-20 | CURRENT | n/a | none | Read-only (`git config --get remote.origin.url`). |
| .claude/skills/speckit-git-validate/SKILL.md | tooling skill (git extension) | a19f2d6 2026-09-20 | CURRENT | n/a | none | Branch names `042-production-readiness-audit` pass; no specs/042-* folder exists (it would warn). |
| .claude/skills/speckit-implement/SKILL.md | tooling skill | a19f2d6 2026-09-20 | CURRENT | n/a | none | Mentions eslint/prettier ignore files conditionally; repo uses oxlint, so those branches are not taken. |
| .claude/skills/speckit-plan/SKILL.md | tooling skill | a19f2d6 2026-09-20 | CURRENT | n/a | none | Uses setup-plan.ps1 (exists). Does not copy the project's Constitution Check gates; the plan must (constitution.md:292). |
| .claude/skills/speckit-specify/SKILL.md | tooling skill | a19f2d6 2026-09-20 | CURRENT | n/a | none | Writes .specify/feature.json, which still points at specs/038-dermatology-module (039-041 were not created through it). |
| .claude/skills/speckit-tasks/SKILL.md | tooling skill | a19f2d6 2026-09-20 | CURRENT | n/a | none | States "Tests are OPTIONAL"; project rule is tests-first (DOC-ROOT-22). |
| .claude/skills/speckit-taskstoissues/SKILL.md | tooling skill | a19f2d6 2026-09-20 | CURRENT | n/a | none | Would create GitHub issues on origin if the GitHub MCP exists; not used by the project (no PRs/issues policy mentioned). |
| .specify/extensions/agent-context/README.md | tooling doc | a19f2d6 2026-09-20 | CURRENT | n/a | none | Opt-in extension; installed (extensions.yml). |
| .specify/extensions/agent-context/commands/speckit.agent-context.update.md | tooling command source | a19f2d6 2026-09-20 | CURRENT | n/a | none | Same text as the skill. |
| .specify/extensions/git/README.md | tooling doc | a19f2d6 2026-09-20 | CURRENT | n/a | none | Hook table matches .specify/extensions.yml; scripts listed exist (bash, powershell, python). |
| .specify/extensions/git/commands/speckit.git.commit.md | tooling command source | a19f2d6 2026-09-20 | CURRENT | n/a | none | Same as skill. git-config.yml sets commit_style conventional but all auto_commit false. |
| .specify/extensions/git/commands/speckit.git.feature.md | tooling command source | a19f2d6 2026-09-20 | CURRENT | n/a | none | Contains the unresolved install-time token `__SPECKIT_COMMAND_SPECIFY__` (line 7); resolved in the skill copy, expected. |
| .specify/extensions/git/commands/speckit.git.initialize.md | tooling command source | a19f2d6 2026-09-20 | CURRENT | n/a | none | Same as skill. |
| .specify/extensions/git/commands/speckit.git.remote.md | tooling command source | a19f2d6 2026-09-20 | CURRENT | n/a | none | Same as skill. |
| .specify/extensions/git/commands/speckit.git.validate.md | tooling command source | a19f2d6 2026-09-20 | CURRENT | n/a | none | Same as skill. |
| .specify/memory/constitution.md | governance (constitution 1.4.4) | bea4bf8 2026-10-23 | STALE | partial (4/7): RLS/forced policy + modules + Express 5/TS/Prisma/Jest/React/Vite versions match (tests/architecture/rls.test.ts, config/modules.ts); FAILED: Bull vs `bullmq ^6.3.8` (server/package.json), OpenAPI/Swagger row has no implementation, Known-drift Branch.code item false (migration 20260922090000_branch_settings:36 adds the unique index), tenant status list lacks `deleted` | architecture/{naming,rls,layering,envelope}.test.ts, rbac/matrix.test.ts, audit/*, auth/* (all exist) | Principles still binding and enforced by tests; wording drifted. DOC-ROOT-06, -09, -10, -28, -29. Version line 1.4.4 agrees with README.md:23. |
| .specify/templates/checklist-template.md | tooling template | a19f2d6 2026-09-20 | CURRENT | n/a | none | Generic. |
| .specify/templates/constitution-template.md | tooling template | a19f2d6 2026-09-20 | CURRENT | n/a | none | Generic. |
| .specify/templates/plan-template.md | tooling template | a19f2d6 2026-09-20 | CURRENT | n/a | none | Generic; has no Constitution Check gate list (supplied by the skill + constitution.md:292-315). |
| .specify/templates/spec-template.md | tooling template | a19f2d6 2026-09-20 | CURRENT | n/a | none | Generic. |
| .specify/templates/tasks-template.md | tooling template | a19f2d6 2026-09-20 | CURRENT | n/a | none | Line 12 "Tests are OPTIONAL" conflicts with constitution IX (DOC-ROOT-22). |
| AGENTS.md | agent rules (Codex) | 06568b6 2026-10-23 | CURRENT | Y (2/2 + gate sweep): every gate command exists in package.json (server typecheck/lint; client build:check; admin build:check; landing build; ui typecheck/lint; scripts/check-migration-safety.mjs); OWNER_ONLY_RESOURCES server/src/config/permissions.ts:199 = client/src/pages/AdminRoles.tsx:57; consumeRefreshToken auth.repository.ts:54; withLock shared/lock.ts:35; invoices:discount permissions.ts:110; users_identity_fill in migration 20261022100000 | layering, envelope, routing, tenant-scope, rls, bypass-usage, no-array-transaction, tenant-tables, security, logging (architecture/), rbac/matrix, architecture/auth-matrix, platform/routes.fixture.ts, locales.test.ts: all exist | Size 23.9 KB (< 30 KB self-limit). Rules accurate; only header counts stale (L3, DOC-ROOT-11) and L218 money wording (DOC-ROOT-26). Mentions no 039-041 rules (ticket/call feed carries no patient field, payment gate) — not wrong, but see DOC-ROOT-03. |
| CLAUDE.md | agent context (Claude) | 41f831a 2026-10-24 | STALE | partial (6/10): FAILED L6-7 "001–038 / v1.34" (spec is 1.40), L43, L335 module kinds, L581 counts, L724 Branch.code, L729-733 "feature in progress", no `# 041` block; PASSED 25+ structure paths via Glob/ls (clinical-exchange/*, shared/{payments,einvoicing,log}/*, derm/text-suggestions components, landing explorer/workspace, platform-*/routes, middleware/*), all `src/cli/*` + `scripts/*` commands, 22 modules (config/modules.ts:30-60), compose profiles (deploy/compose.yaml:138,155,169) | tests/platform/{routes.fixture,matrix,audit}.test.ts, architecture/{security,logging,caddy-logging,observability-stack,alert-rules,tenant-tables,bypass-usage}.test.ts, cli/log-drill.test.ts, packages/ui/test/{themes,theme,theme-init,ThemeChoiceControl}.test.ts(x), e2e/*.spec.ts: all exist | Authoritative map is largely accurate for 001-040; behind HEAD by 041 and MVP v1.37-v1.40. DOC-ROOT-01..06. |
| README.md | project front page | 534c795 2026-10-23 | STALE | partial (3/5): stack table and quick-start commands match (package.json scripts, docker-compose.yml, db:roles order); FAILED spec "v1.34" L22, "001–038" L29/L96, Phase 6 "10/12" L112 | none | DOC-ROOT-07. Phase counts for 0-5, 7-10 recompute correctly from phases.md. |
| client/README.md | workspace readme | 413e601 2026-09-19 | HISTORICAL | n/a | none | Unmodified Vite/oxlint scaffold text; says nothing about the clinic app. DOC-ROOT-23. |
| docs/agents/claude-queue.md | agent hand-off queue | 75bdd10 2026-10-24 | CURRENT | Y (2/2): *Open* is empty; done entry's merge 5f46c5b exists and branch origin/codex/waiting-room-table-task (af29e30, 2026-10-24) is the only unmerged remote branch; "gate 251/251" is a claim (status-report.md:42), not re-run | none | Entry is in Arabic by owner request (template is English) — fine. |
| docs/agents/codebase-map.md | agent map | 06cccf7 2026-10-23 | CURRENT | Y (2/2): all named seams exist (registerTodayCardField appointment.today.ts, registerFollowUpSource, registerLifecycleStep lifecycle.service.ts, registerSpecialtySeeder shared/specialty-seeders.ts, report-events mounted app.ts:233); module kinds "essential / records / tool" match modules.ts | rbac/matrix, architecture/auth-matrix, platform/routes.fixture.ts, migrations/*-grants.test.ts: exist | Does not list 041 seams (call feed, waiting display) — additive gap. |
| docs/agents/recipes.md | agent checklists | 06cccf7 2026-10-23 | CURRENT | Y (2/2): referenced migrations 20261023120000_dermatology_module, 20261014100200_row_level_security (31 hits of fill_organization_id), 20261019110000_user_status_invited exist; prisma/rollback exists | rls.test.ts, tenant-tables.test.ts, naming, migrations, migration-safety, rls/contract.test.ts, isolation/*, migrations/derm-grants.test.ts, platform/{audit-actions,no-patient-data}.test.ts, architecture/modules.test.ts, client permission-labels/light-islands/gallery tests: all exist | — |
| docs/coworker-setup-guide.md | onboarding runbook | 41ef783 2026-10-23 | STALE | partial (4/5): ports/URLs, docker-compose.yml (POSTGRES_PASSWORD mysecretpassword, 5433), .env.example DB_* keys, seed password1** (scripts/seed.ts:31), CLI flags (platform-bootstrap --email/--name, demo-clinic --size, lifecycle-tick --at) all match; FAILED "last checked 2026-10-22 / master with 034", Codex "001–038", shard 1/8 vs AGENTS 4 | communication of server test folders only; names no test file | DOC-ROOT-12. Has 035 and 038 sections despite its own date. |
| docs/owner-actions.md | owner runbook | 534c795 2026-10-23 | CURRENT | partial (1/2: env names, files and Caddy 404 verified in env.ts / deploy/env.production.example / Caddyfile:164-166 / .gitignore:89; FAILED L29 rls-check pass criterion) | none | 26 open items, none ticked. One wrong verification criterion (DOC-ROOT-14, P2). Missing the 041 owner items that are in todo-later (DOC-ROOT-19). |
| docs/production_logging_playbook_extracted.md | reference extraction (third-party PDF) | ad89f00 2026-10-15 | HISTORICAL | n/a | none | Input to feature 029; repo implements it differently (winston, not pino). Authoritative runbook is docs/operations/logging.md. DOC-ROOT-24. |
| docs/rules.md | coding standards | aad8ddb 2026-10-23 | CURRENT | Y (2/2): Modal rule (no backdrop close, Keep editing/Discard, data-discard-safe) at packages/ui/src/Modal.tsx:31,39,154; requireSameSiteRequest security.middleware.ts:53, billing:org lock subscription.service.ts:80, no Zustand in client/package.json | check-migration-safety.mjs, tests/security/card-data.test.ts, tests/subscriptions/races.test.ts: exist | L89-90 still says "CI's migration-safety check" while CI is off (DOC-ROOT-28). |
| docs/tech-stack-learning-guide.md | learning guide | ad89f00 2026-10-15 | STALE | partial (versions OK: TS 5.9/6.0, Vite 8, three 0.180, react-i18next 17, simplewebauthn 14, Jest 30; FAILED table/enum counts, SaaS track range, tenant statuses, no landing/) | none | DOC-ROOT-13. |
| docs/todo-later.md | owner decision list | 1eac05e 2026-10-24 | STALE | partial (spot checks pass: budget 267 KB client/package.json:22; F-004/F-005 final-walk.md:425-426; TENANT_RETENTION_DAYS 90/min 30 env.ts:275; billing/trial/lead defaults env.ts:244-319; AUD-10 backup.sh:69; FAILED header L3 and L332) | final-walk.md §4-§6; specs/{030,038,039,040}/quickstart.md and 028 research.md: exist | 111 open `- [ ]` + 2 ticked. Header says backlog ends at 038 but file has 039/040/041 sections. DOC-ROOT-15..18. |
| phases.md | roadmap record | e8c882d 2026-10-24 | STALE | partial (Phase counts agree with README except Phase 6; 041 line L150 correct; FAILED L15, L40, L148-149, L164) | none | DOC-ROOT-08. Constitution II makes this the single progress record, hence P2. |
| server/tests/README.md | test guide | c76a4fb 2026-10-23 | CURRENT | Y (2/2): env.ts refuses non-_test DB; global-setup truncates (global-setup.ts:62), TEST_UPLOAD_DIR default env.ts:34-35; 77 test folders ("about 75") | setup/db.ts, setup/auth.ts, setup/i18n.ts exist | L9 cites a non-existent AGENTS.md heading "Shared machine" (DOC-ROOT-21). |
| server/tests/communication/README.md | test map (023 §21) | 770c255 2026-10-08 | CURRENT | Y (2/2): italic test names found in worker.test.ts, webhook.test.ts | 13 named files all exist (appointment-triggers, worker, send, channels, webhook, status, notifications, billing-followup-triggers…) | — |
| server/tests/fixtures/perio-reference.README.md | fixture doc | b91fc06 2026-10-02 | CURRENT | Y (2/2): server/src/shared/perio.ts and client mirror client/src/components/perio/metrics.ts exist; client copy client/src/test/fixtures/perio-reference.json exists | tests/fixtures/perio-reference.json | — |
| server/tests/observability/README.md | test map (026/029) | e4d407e 2026-10-18 | CURRENT | partial (1/2): all 22 listed test files + architecture scans (logging, caddy-logging, observability-stack, alert-rules) and setup/log-capture.ts exist; FAILED setup/log-sweep.ts / LOG_SWEEP_FILE (L32) not in repo | as listed | DOC-ROOT-20. |
| server/tests/reports/README.md | test map (025 §21) | dd5c3e3 2026-10-09 | CURRENT | Y (2/2): italic names found (dashboard "answers another day without the next hour", revenue-by-doctor "adds up to the revenue report to the cent"); all 18 test files exist; `npm run seed:report-demo` exists | reports/*.test.ts, billing/provider-income.test.ts, rbac/scope-rank.test.ts, exchange/report-events.test.ts | — |
| server/tests/segmentation/README.md | test map (024 §21) | 653e6cf 2026-10-08 | CURRENT | Y (2/2): export "writes the 27 columns in order", campaign-runner "writes one message per recipient when two runners tick at once" found; performance.test.ts is PERF=1 gated (L19) with template-literal names | segmentation/*.test.ts (20 files) all exist | — |
| docs/clinic_production_readiness_agent_prompt.md | audit prompt (untracked, input to this audit) | untracked | PROPOSED | partial (referenced docs and AUD-01..AUD-23 ids exist; mobile scope claim not applicable — no ios/android/mobile folders; "historical context" paragraph matches HEAD: 041 daily tickets, 039, 038, 035, 032 sandbox) | none | Not product documentation; prescribes the deliverables of this audit. L24 and L19 correctly name specs/041 as the latest. Untracked: owner decides whether to commit it. |

## Drift register — ROOT

| ID | Doc location | Claim | Evidence | Type | Severity | Proposed fix |
|---|---|---|---|---|---|---|
| DOC-ROOT-01 | CLAUDE.md:6-7, :43 (also :40 spec index "v1.34") | "Features 001–038 are built and merged (MVP v1.34)"; "SaaS track … features 027–038, all merged" | docs/mvp-specification-v1.md:3 Document Version 1.40; merges 82a8b8a/bb3f7de/01101ef (039, 040) and 5f46c5b (041); schema has ticket_number (schema.prisma:1107) | stale | P2 | Change to "001–041 … MVP v1.40"; extend the SaaS-track sentence or say "027–038 SaaS, 039-041 front desk". Agents cite this file for the spec version. |
| DOC-ROOT-02 | CLAUDE.md:729-733 (SPECKIT block); .specify/feature.json | "read the current plan at specs/041-waiting-room-table/plan.md (the feature in progress)"; feature.json → specs/038-dermatology-module | 041 merged at 5f46c5b; current branch is 042-production-readiness-audit with no specs/042-* folder; feature.json says 038 | stale | P3 | Re-run `/speckit-agent-context-update` after the audit's spec/plan exists, or reword to "no feature in progress"; owner decision whether the audit gets a specs/042 folder. |
| DOC-ROOT-03 | CLAUDE.md (no `# 041` block; nothing for v1.37-v1.39); AGENTS.md:273-275; docs/agents/codebase-map.md | AGENTS.md §7 requires "a `# NNN` block in CLAUDE.md" per feature; 039 and 040 have one (CLAUDE.md:536, :545) | grep finds 0 hits for ticket_number / call_mode / waiting-display / checked_in_by in CLAUDE.md, AGENTS.md, codebase-map.md, recipes.md; code has them: schema.prisma:1107 (ticket_number), :634 (call_mode), client/src/App.tsx:146 (/waiting-display), appointment.routes.ts:23-24 (GET /calls, no patient field), user.constants.ts:71 (waiting_view); migrations 20261024100000_identity_password_change and 20261024120000_waiting_room_table; MVP v1.37 (§8 rule 23 walk-in, §12 rule 34 currency), v1.38 (§12 rule 35 consultation first), v1.39 (§25 P61 first-time Owner password) | implemented-not-documented | P2 | Add a `# 041` block (tickets, call mode/feed, waiting display, Table/Cards switch, checked_in_by, fee-taken-by) and one-line notes for v1.37-v1.39 to CLAUDE.md; add the privacy rule "call feed carries no patient field" to AGENTS.md §5. |
| DOC-ROOT-04 | CLAUDE.md:581; docs/tech-stack-learning-guide.md:70 | "105 models + 142 enums as of 038"; guide says "≈70 tables, ≈100 enums" | `grep -c '^model ' schema.prisma` = 106, `'^enum '` = 146 | stale | P3 | Update counts (106 / 146) or drop the numbers. |
| DOC-ROOT-05 | CLAUDE.md:335 | "config/modules.ts = 20 modules (22 since 038) (essential / core / specialty / tool …)" | modules.ts:25-60: 22 modules, kinds `essential \| records \| tool`, specialties core/dentistry/dermatology; codebase-map.md:46 states the correct taxonomy | contradiction | P3 | Say "22 modules (kinds essential / records / tool; specialty core / dentistry / dermatology)". |
| DOC-ROOT-06 | CLAUDE.md:724; .specify/memory/constitution.md:270 (vs :260-261) | Known drift: "`Branch.code` uniqueness … enforced in the service not the DB → 006" | server/prisma/migrations/20260922090000_branch_settings/migration.sql:36 `CREATE UNIQUE INDEX "branches_organization_id_code_key"`; constitution.md:260-261 itself says 006 retired the missing constraint | contradiction | P3 | Delete the bullet in both files (constitution PATCH bump per constitution.md:332-333). |
| DOC-ROOT-07 | README.md:22, :29, :96, :112 | "authoritative product spec (v1.34)"; "backlog (001–038, all merged)"; feature table ends at 038; "Phase 6 10/12" | spec 1.40; phases.md:137-151 has 15 Phase-6 items, 13 ticked (037, 039, 040, 041 added); specs/039-041 exist | stale | P3 | Update version, range, add rows 039-041, recompute Phase 6 as 13/15. |
| DOC-ROOT-08 | phases.md:15, :40, :148, :149, :164, :225-229 | 13 models; "30 server suites / 386 tests"; 039 "merge after review"; 040 "pending merge"; 027 "merge … waits for the owner"; renumbering note "billing 032, data lifecycle 033, identity 034, second specialty 035" | 106 models; 77 server test folders; merge commits 01101ef/bb3f7de/82a8b8a (039/040) and 4f8613c (027); README.md:91-93 and phases.md:254,264 give 033 landing, 034 lifecycle, 035 identity, 038 dermatology | stale | P2 | Refresh these lines (they are the "single record" of progress per constitution II); mark the L225-229 note historical or correct it. |
| DOC-ROOT-09 | .specify/memory/constitution.md:225; phases.md:16 | Tech row: "OpenAPI 3.0 via Swagger — introduced by the first feature that adds a new public module"; phases item "API Contract (OpenAPI Spec)" unticked | No swagger/openapi dependency in server/package.json, no *openapi* file in repo; public module exists (server/src/public.router.ts, feature 031) | documented-not-implemented | P3 | Owner decision: generate OpenAPI (needed for any future mobile/integration track, cf. audit prompt §H) or amend the constitution row. |
| DOC-ROOT-10 | .specify/memory/constitution.md:219, :178-179, :140, :272, :337-340 | "Bull for background jobs"; statuses "trialing, active, past_due, suspended, cancelled"; "Feature 030 adds public routes"; identity memberships "(032)"; later features "shift by one (billing 032, data lifecycle 033, identity 034, second specialty 035)" | server/package.json `bullmq ^6.3.8`; migration 20261021090000_organization_status_deleted and AGENTS.md:189 (`deleted` terminal); public site/routes are 031 (constitution.md:235 itself); identity is 035, lifecycle 034, dermatology 038 | wrong feature number / stale | P3 | PATCH bump: BullMQ, add `deleted`, correct feature numbers. |
| DOC-ROOT-11 | AGENTS.md:3; docs/coworker-setup-guide.md:308 | "features 001–038 are built and merged" | 039-041 merged | stale | P3 | Change to 001–041. |
| DOC-ROOT-12 | docs/coworker-setup-guide.md:3-4, :290 | "Last checked … 2026-10-22 (master with feature 034 …)"; client shards `1/8…8/8` | Guide already documents 035 (L235) and 038 (L250); master is 041 (hall screen /waiting-display, call modes, first-time Owner password not mentioned); AGENTS.md:131 says `--shard=k/4` | stale | P3 | Re-verify the guide on a clean checkout, update date/scope, align shard count with AGENTS.md. |
| DOC-ROOT-13 | docs/tech-stack-learning-guide.md:9-16, :216, :221 | Folder tree has no `landing/`; "SaaS track (features 027–033)"; tenant status "active / suspended / cancelled" | landing/ (Astro 7) exists; features run to 041; shared/tenant-status.ts and constitution list trialing, active, past_due, suspended, cancelled, deleted | stale | P3 | Add landing/ and Astro to the tree/tables; update range and status list. |
| DOC-ROOT-14 | docs/owner-actions.md:29 | "`node dist/cli/rls-check.js` (must print no table)" | server/src/cli/rls-check.ts:28-34 always prints "Covered by a forced policy (N): …" and exempt tables, prints `PROBLEM — …` and exits 1 on failure; docs/operations/incident-response.md:155 says "must exit 0" | contradiction | P2 | Reword: "must exit 0 and print no PROBLEM line" — an operator following the current text would treat the normal table list as failure or miss the PROBLEM line. |
| DOC-ROOT-15 | docs/todo-later.md:3, :121-123 | "Open items after feature 038 — the whole backlog 001–038 is merged" | File contains 039 (L172), 040 (L107), 041 (L95) sections; backlog is 001-041 | stale | P3 | Reword header to "after feature 041"; keep the "Queued features" note. |
| DOC-ROOT-16 | docs/todo-later.md:332 | "`MFA_ENFORCE_PRIVILEGED` is forced on in production — confirm the production env file sets the policy you want" | server/src/config/env.ts:257 `nodeEnv === 'production' ? true : flag(...)`; deploy/env.production.example has no such variable | misleading claim | P3 | Delete the item or say "nothing to set; production always enforces". |
| DOC-ROOT-17 | docs/todo-later.md:174 (039 "Confirm the default ON") | Owner confirmation pending for a default that is already live | migration 20261023150000_checkin_payment/migration.sql:8-9 `NOT NULL DEFAULT true` applies to every existing clinic; schema.prisma:510-511; not listed in docs/owner-actions.md or go-live-checklist | unreviewed business decision | P2 | Owner decision: keep ON for existing clinics or flip by a data step; add it to the go-live checklist so a clinic is not surprised by *Awaiting payment*. |
| DOC-ROOT-18 | docs/todo-later.md:15, :50 vs README.md:3 and CLAUDE.md (operating-countries) | README: "dental clinics in Saudi Arabia and the Gulf"; todo-later: "money is two-decimal everywhere — confirm the pilot countries" (KWD, BHD, OMR, JOD) | server/src/shared/operating-countries.ts:18-23 offers KW/BH/OM/JO with those currencies (used by sign-up); shared/money.ts:6 `toFixed(2)`, billing-math.ts:15-18 integer cents; signup.validator.ts:4 accepts those countries at self-service sign-up; billing-settings.validator.ts:6 lets the clinic pick any ISO 4217 currency | documented-not-implemented / unreviewed business decision | P1 | Owner decision before onboarding any KW/BH/OM/JO clinic: either implement per-currency minor units (H4, Lane 3) or restrict sign-up/operating countries and the currency picker to two-decimal currencies, and say so in README/go-live checklist. Silent rounding of fils is a financial-record error. |
| DOC-ROOT-19 | docs/owner-actions.md (whole file) vs docs/todo-later.md | owner-actions is "the commands only the owner runs"; todo-later holds the decisions | Duplicate/diverging items: CI (owner-actions:10 vs todo-later:328), Playwright (:12 vs :91, :67), restore drill (:30 vs :210), AUD-10 (:31 vs :44), `identity-check` (:29 vs :168); 041 owner items (todo-later:95-105) and the 039 default (:174) are absent from owner-actions; 111 open items with no priority marker | stale / duplication | P3 | Add a "blocks pilot / blocks paid launch" column (see section 3 below) or a single prioritised owner list; cross-link duplicates. |
| DOC-ROOT-20 | server/tests/observability/README.md:32 | "`tests/setup/log-sweep.ts` writes every line of a run to `LOG_SWEEP_FILE` for the SC-003 sweep" | server/tests/setup/ lists audit, auth, db, env, global-setup, i18n, identity, isolation, log-capture, mfa, platform, pow, scheduling, tar-reader, webauthn — no log-sweep.ts; no other reference to LOG_SWEEP_FILE under server/ | missing file | P3 | Remove the sentence or restore the helper if SC-003 still needs it. |
| DOC-ROOT-21 | server/tests/README.md:9 | "shared-machine rules are in `AGENTS.md` (§3 *Shared machine*)" | AGENTS.md §3 (L114-141) has no such heading; the rules are the paragraphs "Your own test database…" and "One test process on the machine at a time" | contradiction | P3 | Cite "AGENTS.md §3 (own test database / one test process)". |
| DOC-ROOT-22 | .specify/templates/tasks-template.md:12 and .claude/skills/speckit-tasks/SKILL.md ("Tests are OPTIONAL") | Template says tests are optional | constitution.md:196-197 (Principle IX: a feature without tests is not done); AGENTS.md:149-150 (tests first, run red) | contradiction | P3 | Owner decision: override the template via a project preset so generated tasks.md always carries the tests-first phase. |
| DOC-ROOT-23 | client/README.md | Whole file is the Vite template ("This template provides a minimal setup…") | No project content; root README.md and docs/coworker-setup-guide.md hold the real instructions | stale | P3 | Replace with a 5-line pointer to README.md / AGENTS.md or delete. |
| DOC-ROOT-24 | docs/production_logging_playbook_extracted.md (title block, §8 prompt) | Verbatim structured extraction of a third-party free guide (author named) incl. its full AI prompt | No licence/permission note in the file; repo logging uses winston (config/logger.ts), the guide's samples use pino | unreviewed business decision | P3 | Owner decision: confirm redistribution is allowed or replace by a link + short summary; add "reference only" banner. |
| DOC-ROOT-25 | repo root (untracked `clinic_system.rar`, 2.3 MB); .gitignore | Archive of unknown contents sits untracked and not ignored (.gitignore:22 ignores only `/Fonts/`) | `git status` shows `?? clinic_system.rar`; `speckit.git.commit` runs `git add .` (all auto_commit keys currently false) | missing file / hygiene | P3 | Owner: move it out of the working tree (or ignore it) after confirming it contains no `.env*` or backups; agents must not extract it. |
| DOC-ROOT-26 | AGENTS.md:218 | "Money — decimal strings through `shared/money.ts` / `billing-math.ts` … never floats" | server/src/shared/money.ts:1-6 says money "stays plain JS numbers rounded to 2dp" (`Math.round(n * 100) / 100`); only billing-math.ts:15-18 works in integer cents | misleading claim | P3 | Reword: "billing math in integer cents (billing-math.ts); shared/money.ts only formats/rounds to 2 dp". |
| DOC-ROOT-27 | AGENTS.md:131 vs docs/coworker-setup-guide.md:290 | Client Vitest shards: `k/4` vs `1/8…8/8` | (see DOC-ROOT-12) | contradiction | P3 | Pick one number and use it in both. |
| DOC-ROOT-28 | docs/rules.md:89-90; .specify/memory/constitution.md:231, :289-290 | "fails CI's migration-safety check" / merge only on green CI | CI workflow disabled on GitHub since 2026-10-18 (owner-actions.md:10, todo-later.md:328); local equivalent AGENTS.md:135 | stale | P3 | Add "(locally: AGENTS.md §3 until CI is re-enabled)" to rules.md. |
| DOC-ROOT-29 | phases.md:225-229, constitution.md:337-340 | Feature-number shift notes: "public site 031, billing 032, data lifecycle 033, identity 034, second specialty 035" | Final numbers: 033 landing, 034 lifecycle, 035 identity, 036 body figure, 037 reception, 038 dermatology (README.md:89-96) | wrong feature number | P3 | Mark both notes "superseded by the 2026-10-20/22 renumbering" or rewrite. |

## Open owner items — ROOT

Basis: every unticked `- [ ]` line in `docs/owner-actions.md` (26), `docs/todo-later.md` (111; two ticked lines L246 and L266 excluded) and the unticked items of `phases.md` (11); `docs/agents/claude-queue.md` has no open entry. "Blocks pilot?" is a documentation-based judgement for the first real clinic pilot (`docs/operations/pilot-exit.md`); the owner confirms. "paid launch" marks items that block taking money from clinics but not an unpaid pilot.

| Source path:line | Item | Area (legal/provider/clinical/pricing/ops/security/UX) | Blocks pilot? (yes/no/unclear) |
|---|---|---|---|
| docs/owner-actions.md:10 | Turn CI back on (`gh workflow enable CI`); local gate is the only gate until then | ops | unclear |
| docs/owner-actions.md:11 | Protect `master` (block force-push/deletion; later require CI checks) | security | no |
| docs/owner-actions.md:12 | Run the Playwright e2e suite once on a machine with enough Docker memory (never run since the CI fixes) | ops | unclear |
| docs/owner-actions.md:13 | Watch the backup-restore drill pass in CI once (needs :10) | ops | unclear |
| docs/owner-actions.md:17 | Strong production secrets (JWT, platform JWT, public challenge, payment webhook, Redis, DB roles, TLS ask token); env.ts:398-410 refuses weak ones | security | yes |
| docs/owner-actions.md:18 | `COOKIE_SECURE=true`, `TRUST_PROXY=1`, `CORS_ORIGINS` = real app origin | security | yes |
| docs/owner-actions.md:19 | Create the platform master key file and back it up separately from DB backups | security | yes |
| docs/owner-actions.md:20 | `PLATFORM_ALLOWED_IPS` = office/VPN; check admin host answers 404 elsewhere | security | yes |
| docs/owner-actions.md:21 | Keep `PAYMENT_GATEWAY=none` until gateway (D7) and ZATCA onboarding; fill `SELLER_*` | provider | no (paid launch: yes) |
| docs/owner-actions.md:22 | Secret store, TLS to Postgres/Redis, encryption at rest on the chosen hosting (D3) | security | yes |
| docs/owner-actions.md:26 | Decide hosting region with counsel (D3) before any real clinic data | legal | yes |
| docs/owner-actions.md:27 | DNS to the server, real certificates, verify `clinic_rt` cookie flags in a browser | ops | yes |
| docs/owner-actions.md:28 | Wildcard certificate (DNS-01) before `TENANT_SUBDOMAINS=true` | ops | no |
| docs/owner-actions.md:29 | On the server: `db:roles`, `rls-check`, `identity-check` before/after deploy (wording defect DOC-ROOT-14) | security | yes |
| docs/owner-actions.md:30 | Offline `age` key, hourly backups + heartbeat alert, first restore drill recorded in the console, then quarterly | ops | yes |
| docs/owner-actions.md:31 | Decide how patient documents are encrypted in backups (AUD-10; backup.sh:69 mirrors plain files) | security | yes |
| docs/owner-actions.md:32 | Uptime monitor on `/health/ready`, `GRAFANA_ALERT_EMAILS`, trigger each alert, logging drill | ops | yes |
| docs/owner-actions.md:36 | Second platform owner; two passkeys per operator; consider "passkey required" | security | unclear |
| docs/owner-actions.md:37 | Every clinic Owner/Admin enrols an authenticator and saves recovery codes | security | yes |
| docs/owner-actions.md:38 | Name an on-call person; they read `incident-response.md` | ops | yes |
| docs/owner-actions.md:39 | Start Meta Tech Provider approval; one WhatsApp number per production clinic | provider | unclear |
| docs/owner-actions.md:43 | External penetration test (app, API, console) before the first paying clinic | security | unclear |
| docs/owner-actions.md:44 | Legal review: privacy policy, terms, DPA, PDPL wording and 30-day deadline, `TENANT_RETENTION_DAYS` (D10), record/audit retention | legal | yes |
| docs/owner-actions.md:48 | Passkeys on a real device; Owner second-factor screens with a real authenticator app | security | unclear |
| docs/owner-actions.md:49 | Real WhatsApp/SMS/e-mail delivery once providers are configured | provider | unclear |
| docs/owner-actions.md:50 | Front-desk walk with the tester (N20); 038 design-partner walk before dermatology becomes *available* | UX | no |
| docs/todo-later.md:9 | F-004 cohort export ignores the chart/perio data set: build it or narrow spec §10 X2 | clinical | no |
| docs/todo-later.md:11 | F-005 microbiology samples cannot be edited/deleted in the UI (§10 P23) | clinical | no |
| docs/todo-later.md:12 | Client bundle 266.9/267 KB: raise budget or shrink main chunk (budget `client/package.json:22`) | ops | no |
| docs/todo-later.md:15 | Clinic currency locks at first invoice/payment; per-invoice snapshot needs H4 approval | pricing | unclear |
| docs/todo-later.md:18 | Confirm walk-in check-in at any hour (after hours/holidays; overlap only a warning) | clinical | no |
| docs/todo-later.md:20 | Confirm multi-tooth entry rules (one item per tooth, same price, surfaces per tooth) | clinical | no |
| docs/todo-later.md:23 | F-007 dev `server/.env` connects as superuser so RLS is off in development; point at `clinic_app` | security | no |
| docs/todo-later.md:25 | Assistants' dashboard is empty (§20 note a): keep or show branch appointments | UX | no |
| docs/todo-later.md:27 | F-013 Today card shows visit category and booked type together | UX | no |
| docs/todo-later.md:29 | F-020 sticky visit header ~240 px at laptop height | UX | no |
| docs/todo-later.md:31 | F-026 audit-log descriptions are technical strings with ids | security | no |
| docs/todo-later.md:32 | Small UI items F-009, F-012, F-014, F-016, F-019, F-021, F-022, F-024, F-035 | UX | no |
| docs/todo-later.md:37 | Browser security checks the agent left (support session, suspended clinic, lockout, owner 2FA, console step-up, renamed upload, CSP/HSTS on prod-like stack, PoW, rate limits) | security | unclear |
| docs/todo-later.md:44 | AUD-10 documents mirrored to backup remote unencrypted: choose per-file `age` (recommended) or rclone crypt | security | yes |
| docs/todo-later.md:47 | A8-2 work added to a reopened visit after invoicing is never billed or flagged; choose *unbilled work* list and/or supplementary draft | pricing | unclear |
| docs/todo-later.md:50 | Three-decimal currencies (KWD, BHD, OMR, JOD): money is two-decimal — confirm pilot countries or plan the change (DOC-ROOT-18) | pricing | unclear |
| docs/todo-later.md:52 | Tell staff about behaviour changes (Admins cannot edit Owners, hub scope, console dates day-first…) | UX | no |
| docs/todo-later.md:56 | W-05 check-in/no-show accepted on another day; false no-show counts; recommended day rules (spec §8) | clinical | unclear |
| docs/todo-later.md:59 | W-13 manual messages need a branch phone; explain/link in the send dialog, ask in `bootstrap` | provider | no |
| docs/todo-later.md:63 | W-09 clinics from `bootstrap` before 2026-10-20 have no specialty (charts read-only): set Dentistry per clinic | ops | unclear |
| docs/todo-later.md:65 | Publish a plan before go-live (fresh DB hides every plan; sign-up shows "No plans") | pricing | unclear |
| docs/todo-later.md:67 | Not run by the agent: Playwright run, CI backup drill with fixed env, unwalked parts of the live walk | ops | unclear |
| docs/todo-later.md:73 | Point dev `DATABASE_URL` at `clinic_app`, define `DB_*_PASSWORD` above the URLs, run `db:roles` | security | no |
| docs/todo-later.md:75 | Dev DB lacks 028 migrations / stale checksum: reset or repair, then deploy/roles/seed | ops | no |
| docs/todo-later.md:78 | Drop throwaway database `clinic_system_dev028` | ops | no |
| docs/todo-later.md:80 | Fill `SUPPORT_PHONE/WHATSAPP/EMAIL` (plan-limit message shows "—" when empty; also needed in `deploy/.env`) | ops | no |
| docs/todo-later.md:84 | Walk passkeys on a real device (two passkeys, passkey-required, code recovery) | security | unclear |
| docs/todo-later.md:86 | Walk support-session tab in a browser (banner, refused save, Owner approval/end) | security | unclear |
| docs/todo-later.md:89 | Walk clinic Owner second-factor screens (QR, code, recovery codes, reset) | security | unclear |
| docs/todo-later.md:90 | Messages cap with a real channel (own WhatsApp counted; 110 % rule on shared channel) | provider | unclear |
| docs/todo-later.md:91 | Playwright end-to-end run (support-session and entitlements specs never run) | ops | unclear |
| docs/todo-later.md:93 | Console walk in Arabic and English (plans, features, leads, announcements) | UX | no |
| docs/todo-later.md:97 | 041: walk the waiting-room table with the front-desk tester (tickets, Call patient, Fee taken by, Table/Cards, phone width) | UX | no |
| docs/todo-later.md:99 | 041: choose each branch's call mode (table only / sound / sound + hall screen) | ops | no |
| docs/todo-later.md:101 | 041: pick the hall TV/browser and the staff account it stays signed in with (Appointments Read only) | ops | no |
| docs/todo-later.md:103 | 041: give staff an *Employee number* so *Checked in by* / *Fee taken by* show it | ops | no |
| docs/todo-later.md:105 | 041 later: spoken announcement, printed ticket slip, public hall-screen link (not built) | UX | no |
| docs/todo-later.md:112 | 040: review 200 starter sentences written by the agent (Arabic and English) | clinical | unclear |
| docs/todo-later.md:115 | 040: fields left without the Suggestions button (template editor, campaign copy, …) | UX | no |
| docs/todo-later.md:117 | 040: fourteen fixed kinds of field; add `patient_notes`? | UX | no |
| docs/todo-later.md:119 | 040: walk quickstart scenarios 1-6 in both languages | UX | no |
| docs/todo-later.md:133 | 038: dermatology chosen without pilot demand; score specialties in the Demand view after the pilot | pricing | no |
| docs/todo-later.md:136 | 038: clinical sign-off of ~80 catalogue entries and 16 starter services | clinical | no |
| docs/todo-later.md:139 | 038: coverage wording and public page ("Early access") | legal | no |
| docs/todo-later.md:141 | 038: plans and prices (derm paid add-on? D4) | pricing | no |
| docs/todo-later.md:143 | 038: give dermatology to 1-2 design partners, walk, then move to *available* | clinical | no |
| docs/todo-later.md:145 | 038: illustrator's body-map drawing (optional) | UX | no |
| docs/todo-later.md:147 | 038: biopsy turnaround fixed at 14 days; make a clinic setting? | clinical | no |
| docs/todo-later.md:148 | 038: HEIC photographs refused; convert on upload later? | clinical | no |
| docs/todo-later.md:149 | 038: browser walk both languages (lesion, observation, photos, compare, biopsy, laser course, prints) | clinical | no |
| docs/todo-later.md:159 | 035: who may belong to several clinics (restrict per plan?) | pricing | no |
| docs/todo-later.md:160 | 035: sign-in e-mail change rule (person with password; clinic only while single-clinic) | security | no |
| docs/todo-later.md:162 | 035: shared second factor reset only by platform support, or by the primary clinic? | security | no |
| docs/todo-later.md:164 | 035: creating a second clinic for an existing person while signed in (not built) | UX | no |
| docs/todo-later.md:166 | 035: drop old sign-in columns on `users` after the pilot (rollback script needs them until then) | ops | no |
| docs/todo-later.md:168 | 035: run `identity-check` before and after the deploy (identity.md) | ops | unclear |
| docs/todo-later.md:169 | 035: manual walk with two clinics and one doctor, both languages | UX | no |
| docs/todo-later.md:174 | 039: confirm default ON for every clinic incl. existing (migration already applied it; DOC-ROOT-17) | pricing | unclear |
| docs/todo-later.md:178 | 039: walk quickstart (Awaiting payment, Take payment, Let in without payment, doctor's view) | UX | no |
| docs/todo-later.md:181 | 039: tell the desk how to handle patients who cannot pay and refunds after admission | ops | no |
| docs/todo-later.md:186 | 037: walk the front desk with the tester (N20) | UX | no |
| docs/todo-later.md:189 | 037: who may discount (Receptionist has no discount by default; set max %) | pricing | no |
| docs/todo-later.md:192 | 037: visit-page buttons (D1): share a *More* button for Treatment plan / Documents? | UX | no |
| docs/todo-later.md:194 | 037: patient CSV import keeps only the ID number; want an ID-type column? | UX | no |
| docs/todo-later.md:198 | 034: retention period `TENANT_RETENTION_DAYS` (90 d placeholder, D10) — confirm with lawyer, set in `deploy/.env` | legal | yes |
| docs/todo-later.md:201 | 034: which plans get custom domains (D9) and whether extra cost | pricing | no |
| docs/todo-later.md:203 | 034: lawyer reads PDPL data-request wording, 30-day deadline and reminder e-mails | legal | yes |
| docs/todo-later.md:206 | 034: brand on clinic addresses / e-mail links (D12) | legal | no |
| docs/todo-later.md:208 | 034: turning clinic addresses on (wildcard DNS, `TENANT_SUBDOMAINS`, `APP_BASE_DOMAIN`, `TLS_ASK_TOKEN`; Let's Encrypt limits) | ops | no |
| docs/todo-later.md:210 | 034: first restore drill on a separate machine, recorded in the console; then quarterly | ops | yes |
| docs/todo-later.md:212 | 034: browser walk of export, deletion, data requests, address change, hand-over | UX | no |
| docs/todo-later.md:219 | 034 review: check roles of clinics created before the first API start (short grant counts) | security | unclear |
| docs/todo-later.md:224 | 034 review (P3): confirm account/clinic before redeeming a hand-over code | security | no |
| docs/todo-later.md:226 | 034 review (P3): wildcard certificate so on-demand issuance is only for custom domains | ops | no |
| docs/todo-later.md:229 | 034 review (P3): custom-domain squatting/pointing rules, plan-drop handling | security | no |
| docs/todo-later.md:233 | 034 review (P3, legal): may an overdue data request still be extended? | legal | no |
| docs/todo-later.md:235 | 034 review (P3, spec §17): a "system" actor in the clinic audit log for daily-job changes | security | no |
| docs/todo-later.md:237 | 034 review (P3): large clinics — keyset paging, multipart over 5 GB, batched deletes | ops | no |
| docs/todo-later.md:238 | 034 review (P4): rate-limit tenant-host, HSTS subdomains, deleted-clinic console writes, and other small items | security | no |
| docs/todo-later.md:248 | 033/036: sign off the body-figure look (AR/EN, desktop/phone, tokens `--color-scene-bone/organ`) | UX | no |
| docs/todo-later.md:251 | 033: review all 28 tour screenshots before they go public | legal | no |
| docs/todo-later.md:253 | 033: edit the copy of twelve not-yet specialties in the console | UX | no |
| docs/todo-later.md:255 | 033: optional 3D body later (renderer seam) | UX | no |
| docs/todo-later.md:256 | 033: browser walk of the public journey, both languages | UX | no |
| docs/todo-later.md:262 | Visit page with buttons: review session with the owner's brother; decide what to cancel/move | clinical | no |
| docs/todo-later.md:272 | 032: choose the KSA payment gateway (D7); real driver implements `shared/payments/gateway.ts` | provider | no (paid launch: yes) |
| docs/todo-later.md:276 | 032: ZATCA onboarding (CSID, production certificate); replace `EINVOICE_PROVIDER=sandbox` | legal | no (paid launch: yes) |
| docs/todo-later.md:279 | 032: seller details `SELLER_*` are placeholders on every platform invoice | legal | no (paid launch: yes) |
| docs/todo-later.md:281 | 032: real subscription prices (D4); placeholder plan prices are charged until set | pricing | no (paid launch: yes) |
| docs/todo-later.md:283 | 032: VAT rule outside KSA (reverse charge / zero rate); every clinic is charged 15 % | legal | no (paid launch: yes) |
| docs/todo-later.md:284 | 032: confirm dunning schedule (retries 1/3/7, 14-day grace, bank transfer due 14 d; verified env.ts:308-319) | pricing | no |
| docs/todo-later.md:286 | 032: browser walk of subscribe/decline/refund flows | UX | no |
| docs/todo-later.md:292 | 031: brand and domain (D12) — site/e-mails say "Clinic System" until decided | legal | no |
| docs/todo-later.md:294 | 031: real prices and public plans (D4); rebuild the web image | pricing | no |
| docs/todo-later.md:296 | 031: legal review of privacy, terms, DPA, cookies, sub-processors pages (drafts "pending review"); bump `TERMS_VERSION` | legal | yes |
| docs/todo-later.md:298 | 031: clinical review of coverage texts (D18) and real tour screenshots | clinical | no |
| docs/todo-later.md:299 | 031: five-tester timing of the journey (SC-001) and 15-minute first-appointment target (SC-004) | UX | no |
| docs/todo-later.md:300 | 031: set `PUBLIC_CHALLENGE_SECRET` (>= 32 chars) in production (API refuses to start otherwise, env.ts:398) | security | yes |
| docs/todo-later.md:301 | 031: browser walk of site journey, sign-up, checklist, invitation, funnel | UX | no |
| docs/todo-later.md:303 | 031: SMS verification at sign-up (e-mail only today) | provider | no |
| docs/todo-later.md:307 | 029: personal Grafana accounts and `GRAFANA_ALERT_EMAILS` before go-live | ops | yes |
| docs/todo-later.md:308 | 029: time the 60-second test by hand; run the console logging drill against a real deployment | ops | unclear |
| docs/todo-later.md:310 | 029: short-lived job containers not collected by Alloy | ops | no |
| docs/todo-later.md:312 | 029: Loki lines with their own JSON `service` field are labelled with it | ops | no |
| docs/todo-later.md:314 | 029: `message.dispatch.failed` channel field is `'unknown'` | ops | no |
| docs/todo-later.md:316 | 029: S3 "not found" read logged as `outcome: error` (may trip `obs-dependency-failing`) | ops | no |
| docs/todo-later.md:321 | 030: walk every page in Dark mode, EN and AR | UX | no |
| docs/todo-later.md:323 | 030: confirm the slightly changed light-theme contrast | UX | no |
| docs/todo-later.md:328 | Re-enable GitHub Actions CI (duplicate of owner-actions.md:10) | ops | unclear |
| docs/todo-later.md:332 | Confirm `MFA_ENFORCE_PRIVILEGED` in the production env (moot: forced on, DOC-ROOT-16) | security | no |
| docs/todo-later.md:333 | Review lead-retention default (24 months) and trial lengths (14 + 7 days) with the business owner | legal | no |
| phases.md:15 | Database Schema Design (DDL/Prisma) item still unticked with "13 models" text | ops | no |
| phases.md:16 | API Contract (OpenAPI) not produced (DOC-ROOT-09) | ops | no |
| phases.md:141 | UI/UX polish — owner walks pending (015, 020 EN/AR quickstart walks) | UX | no |
| phases.md:151 | Real clinic pilot test — one clinic, five working days (`docs/operations/pilot-exit.md`) | ops | yes |
| phases.md:269 | Design-partner beta — dermatology beta → available after partners' walk | clinical | no |
| phases.md:273 | Later: dedicated database per tenant for an Enterprise contract (D1) | ops | no |
| phases.md:274 | Later: branch switcher / per-user branch access — multi-branch tier (R10) | ops | no |
| phases.md:275 | Later: separate worker containers, load balancing, reporting read replica | ops | no |
| phases.md:276 | Later: interactive sandbox demo tenant; optional 3D anatomy (D19, D20) | UX | no |
| phases.md:277 | Later: integrations — lab, imaging, pharmacy, NPHIES, patient e-invoicing (after tax advice, D15) | provider | no |
| phases.md:278 | Later: departments, care teams, medical-centre workflows | clinical | no |
