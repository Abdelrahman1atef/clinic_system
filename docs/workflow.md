# Development Workflow

## 1. Setup Phase
- Initialize Git repository. ✅
- Monorepo with separate `server` and `client` folders. ✅
- Linting: `oxlint` in both workspaces (`npm run lint`).
- Spec-Driven Development tooling: GitHub Spec Kit (`specify` CLI v1.x) with the Claude Code integration and the `git` + `agent-context` extensions. ✅
  - Install the CLI once per machine: `uv tool install specify-cli --from git+https://github.com/github/spec-kit.git@v1.0.8`
  - Project files: `.specify/` (constitution, templates, scripts, extensions), `.claude/skills/speckit-*/`, `specs/`.
- Setup the private GitHub repository and push initial skeleton. ✅

## 2. Iteration Cycle (Spec-Driven)
For each feature listed in `specs/README.md` (mapped from `phases.md`):

1. **Specify** — `/speckit-specify <description> — implements Spec §N …`
   The `git` extension creates branch `NNN-short-name`; the spec is written to `specs/NNN-short-name/spec.md`.
   The description MUST cite the relevant section(s) of `docs/mvp-specification-v1.md` and the `phases.md` items covered.
2. **Clarify** (optional) — `/speckit-clarify` to resolve `[NEEDS CLARIFICATION]` markers before planning.
3. **Plan** — `/speckit-plan` → `plan.md`, `research.md`, `data-model.md`, `contracts/`, `quickstart.md`.
   The plan's *Constitution Check* MUST evaluate every gate in `.specify/memory/constitution.md`.
4. **Tasks** — `/speckit-tasks` → `tasks.md`.
5. **Analyze** — `/speckit-analyze`; MUST pass before implementation.
6. **Implement** — `/speckit-implement` (backend, then frontend). **Done means `npm test` is green in `server/` and `client/`** (server tests need `docker compose up -d`; they use the isolated `clinic_system_test` database).
7. **Update Phases** — tick the completed items in `phases.md` honestly (⚠ notes for partial work).
8. **Commit** — Conventional Commits; small commits.
9. **Push** — open a PR to `master`.

## 3. Current Action Items
- Run feature `001-foundation-hardening` first (baseline Prisma migrations, repository layer, test harness, dependency clean-up) — see `specs/README.md`.
- Then continue in `specs/README.md` order: RBAC → audit log → auth refresh tokens → rooms/hours/holidays → appointments → …

## 4. Continuous Integration (Future)
- Automated linting and testing on PRs.
- Automatic deployment to staging environment.
