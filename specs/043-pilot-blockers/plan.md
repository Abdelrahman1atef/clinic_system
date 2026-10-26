# Implementation Plan: Pilot Blockers (Wave 0)

**Branch**: `043-pilot-blockers` | **Date**: 2026-10-26 | **Spec**: [spec.md](./spec.md)
**Input**: `docs/audits/2026-10-25-production-readiness/15-next-session-plan.md` §1 tasks 1–9; findings in `08`.

## Summary

Make backups real (buildable image, consistent manifest, a restore that works on a new server, proven by a repeatable
rehearsal), remove the high advisories, show teeth in the reader's notation everywhere, show medical notes as an alert,
correct the operator runbooks and add the alerting minimum. No new table, permission, route or migration.

## Technical Context

**Language/Version**: TypeScript 5 (Node 24), POSIX sh (backup image, Alpine), bash (deploy scripts)
**Primary Dependencies**: Express 5.3 (body-parser 2.4), multer 2.5, nodemailer 10.2; Docker BuildKit; PostgreSQL 15 +
`postgresql16-client`, `age`, `rclone`
**Testing**: Jest architecture tests (static reading of Dockerfiles, ignore files, deploy/backup scripts), Jest CLI tests,
Vitest + Testing Library (client), `deploy/backup/rehearse-local.sh` (disposable containers)
**Constraints**: AGENTS.md Lane 3 — build and test on the branch, merge only after the owner's "merge"; one test process on
the machine at a time; server Jest on disposable Postgres/Redis containers.

## Constitution Check

| Principle | Status |
|---|---|
| I. Spec is the source of truth — MVP v1.41 amends §7 rule 7 (medical notes alert); every other item makes code match O8/O9/O10/§10 | ✅ |
| II. Roadmap — `phases.md` Phase 6 item *audit 2026-10-25 Wave 0 (043)*; ticked at the end | ✅ |
| III. Bilingual — new strings in `client/public/locales/{en,ar}` (parity tests) | ✅ |
| IV. Design system — kit `Badge`, `Textarea`, existing alert chip; tokens only | ✅ |
| V. API envelope — no new route | ✅ |
| VI. Layering — the encounter patient select stays in `encounter.repository.ts`; no migration | ✅ |
| VII. Security — no secret enters an image (ignore-file test); restore never targets the live database; production refuses to start without a backup heartbeat; dependency advisories fixed | ✅ |
| VIII. Tenancy — restore re-creates the RLS roles and checks the policies as `clinic_app`; verify counts as `clinic_bypass` | ✅ |
| IX. Tests — each fix has a test that failed first (Jest / Vitest) or a rehearsal step that failed with the old script | ✅ |

## Project Structure

```text
deploy/backup/{Dockerfile.dockerignore (new), backup.sh, restore.sh, rehearse-local.sh (new)}
deploy/scripts/deploy.sh; .dockerignore; server/.dockerignore
server/{package.json, package-lock.json}
server/tests/architecture/{docker-context (new), backup-role, alert-rules}.test.ts; server/tests/config/…; server/tests/cli/identity-check
server/src/{cli/identity-check.ts, config/env.ts, modules/encounter/encounter.{repository,service}.ts}
deploy/{env.production.example, observability/grafana/provisioning/alerting/rules.yaml}
client/src/{pages/{TreatmentPlan,PerioExam,Invoice}.tsx, components/{treatment-plans/EncounterPlansCard,
  encounters/{VisitSummaryCard,ProcedureDialog}, patients/{hub/OverviewTab,hub/PatientHubHeader,PatientStrip,stripPatient,
  PatientForm,form-values}, perio/PerioAssessmentCard, billing/InvoiceLineDialog}.tsx, reports/*}
docs/operations/{backup-restore,deployment,identity,incident-response,release-rollback,go-live-checklist}.md
```

## Phases

1. Backups (US1) — tests first, then the ignore files, deploy.sh, backup.sh, restore.sh, the rehearsal.
2. Dependencies (US2).
3. Tooth notation (US3) — tests first per screen, then each screen and the architecture test.
4. Medical notes (US4) — spec amendment v1.41, tests first, server encounter patient select, client alerts and form.
5. Runbooks and alerting (US5).
6. Gate, docs, release record, report to the owner.

## Complexity Tracking

None — no new dependency, table, permission or route.
