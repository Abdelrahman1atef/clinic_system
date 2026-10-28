# Implementation Plan: Doctor's Visit Flow (clinic feedback 2026-10-27, G3)

**Branch**: `051-doctor-visit-flow` | **Spec**: [spec.md](./spec.md) | **MVP**: v1.49 ([mvp-amendment.md](./mvp-amendment.md))
**Lane**: 3 (H1), owner "go" 2026-10-28; merge on the owner's "merge". Line numbers are `clinic_system-047`'s.

## Summary
Client: one *Open visit*, *Close visit* on the page and the doctor's row, an *Open / Closed visits / All* waiting room for
providers, one *Diagnosis* section, *Visits* with a per-visit upload, quantity locked per tooth, *Tooth* and *Linked to*
columns, a diagnosis picker. Server: `procedures.diagnosis_id`, `organizations.services_need_diagnosis`, link checks,
the quantity-per-tooth rule, the removal guard, two fields on the visit detail. No new route, permission or state.

## Technical Context
TypeScript; Express 5 + Prisma (server), React + Vite + Vitest (client), Playwright (e2e). PostgreSQL with forced RLS
(`procedures`, `organizations` already covered). Scale: one clinic pilot; the extra detail query is one indexed read.

## Constitution Check (`.specify/memory/constitution.md` gates)
| Gate | Status |
|---|---|
| I Spec first — §5, §8 rules 18/27, §9 rules 8/10/16/21/26/27, §19, §20, §21, §22 amended to v1.49 before code | ✅ T003 |
| II `phases.md` item *Doctor's visit flow (G3)* added and ticked | ✅ T003, T043 |
| III Every new string `en` + `ar` (client translation/help, server locales) | ✅ |
| IV Kit only — `FileTrigger`, `Modal`, `Select`, `Combobox`, `Alert`, `SegmentedControl`; no raw tags; tokens only | ✅ |
| V Responses through `utils/response.ts` (existing controllers) | ✅ |
| VI routes → validator → controller → service → repository; Prisma only in `encounter.repository.ts`; migration via `prisma:migrate` | ✅ |
| VII JWT + §20 unchanged (no new route); writes audited by the existing procedure / organisation registry entries | ✅ |
| VIII UUID FK, org scoping through RLS + same-patient check; §19 index `procedures(diagnosis_id)` | ✅ |
| IX Tests for every FR, §21 rows and the quantity rule, seen red first | ✅ |
| Runtime dependencies | none |
| 1.2.0 migration additive (previous release ignores the columns); no new public route; nothing clinical logged | ✅ |
| 1.3.0 organisation in every new repository function; client ids resolved in the organisation; two-organisation test | ✅ |
| 1.4.0 no new table; queries in the transaction-local organisation; no bypass; no new resource; support-session writes denied as today | ✅ |

## Migration `2026102812xxxx_doctor_visit_flow` (timestamp after the last merged migration)
```sql
ALTER TABLE "procedures" ADD COLUMN "diagnosis_id" UUID;
ALTER TABLE "procedures" ADD CONSTRAINT "procedures_diagnosis_id_fkey"
  FOREIGN KEY ("diagnosis_id") REFERENCES "diagnoses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "procedures_diagnosis_id_idx" ON "procedures"("diagnosis_id");
ALTER TABLE "organizations" ADD COLUMN "services_need_diagnosis" BOOLEAN NOT NULL DEFAULT false;
```
Additive, no data step, no `rollback-safe` note needed. Diagnoses are soft-deleted, so SET NULL fires only on tenant
deletion, where `deletionOrder()` removes procedures first (`shared/tenant-tables.ts:111`); no class change.
`schema.prisma`: `Procedure.diagnosis_id` + relation (`:1369-1415`), `Diagnosis.procedures` back-relation (`:1300-1333`),
`Organization.services_need_diagnosis` beside `voice_dictation_enabled` (`:500`).

## Server (`server/src`)
- `modules/encounter/encounter.constants.ts:59-64` — `diagnosis_id` in `PROCEDURE_CREATE_FIELDS` (and so UPDATE);
  `LINKABLE_DIAGNOSIS_KINDS = ['diagnosis']`.
- `encounter.validator.ts:187-198` — `uuidBody('diagnosis_id', true)` (null allowed) in `validateProcedure`.
- `encounter.repository.ts` — `findCategorySettings` (`:83-84`) also selects `services_need_diagnosis`;
  `findLinkableDiagnosis(id)` (encounter status, provider, patient, kind, deleted_at); `findEarlierDiagnoses(patientId,
  excludeEncounterId, providerId?)` (non-cancelled visits, kind diagnosis, not deleted, newest first, take 50);
  `findLiveProceduresLinkedTo(diagnosisId)`; `DETAIL_INCLUDE.procedures.include.diagnosis` select (`:31-44`).
- `encounter.service.ts`:
  - `DEFAULT_CATEGORY_SETTINGS` + `services_need_diagnosis: false` (`:156`).
  - `assertDiagnosisLink(diagnosisId, encounter, actor, scope)` → `validationError([{ field: 'diagnosis_id', key:
    'errors.diagnosis_link_invalid' }])` (FR-010). Used by `addProcedure` (`:698-771`) and `updateProcedure` (`:784-873`).
  - `addProcedure`: setting on and no `diagnosis_id` → `errors.procedure_diagnosis_required`; `updateProcedure`: `diagnosis_id:
    null` with the setting on (and the row had one) → same key; status-only cancel untouched (`:790-791`).
  - `assertQuantityPerTooth({ tooth, kind, quantity, previous })` (FR-014): kind = `body.dental.kind`, else the stored
    `tooth_procedure.kind`; spanning = `COVERED_TEETH_KINDS` (`shared/dental-rules.ts:228`); key `errors.quantity_per_tooth`
    on field `quantity`. Called before `computeTotal` in both writes.
  - `removeDiagnosis` (`:590-597`): live linked procedures → `new AppError(409, 'errors.diagnosis_linked_to_service',
    undefined, { services })`.
  - `getEncounterDetail` (`:307-308`): `{ ...serializeDetail(row), services_need_diagnosis, earlier_diagnoses }` — the list
    only for In-progress, own scope → `providerId = actor.id`, widen (assistant) → `[]`; `serializeProcedure` (`:61-89`)
    keeps `diagnosis_id` and adds `diagnosis`.
- `modules/organization/organization.constants.ts:14-16` + `organization.validator.ts:34` — boolean `services_need_diagnosis`.
- `config/locales/{en,ar}/translation.json` — `errors.diagnosis_link_invalid`, `errors.procedure_diagnosis_required`,
  `errors.quantity_per_tooth`, `errors.diagnosis_linked_to_service`; `errors.encounter_empty` (`en :96`) "…closing".
- Demo: `cli/demo-clinic.ts:284-289` and `cli/demo/showcase.ts:279-295, 364-371` pass the recorded diagnosis id.
- Untouched: `invoice.*` (one line per procedure, `invoice.service.ts:157-160`), §20 matrix, audit registry (`audit.registry.ts:98-100`
  snapshots carry the column), `clinical-exchange/fhir.ts` (reasonReference later).

## Client (`client/src`)
- `api/encounters.ts` — `Procedure` (`:71`) `diagnosis_id`, `diagnosis`; `EncounterDetail` (`:125`) `services_need_diagnosis`,
  `earlier_diagnoses`; `ProcedureInput` (`:226`) `diagnosis_id`. `api/organizations.ts:19-38` the setting.
- `components/appointments/useTodayActions.tsx` — `showOpen` replaces `showStart`/`showOpenVisit` (`:100-103`) with a `mode`
  start | open; completed rows (`:258-261` neighbours) get *Open visit*; new `close_visit` entry after `open_visit` (`:248-249`)
  with a confirm `Modal` (as `EarlyActionConfirm`) in `dialogs` (`:271-327`). 052 later widens the invoice gates (`:106-121`).
- `WaitingTable.tsx:21-22, 74-82` — provider filter set + `open` default + counts; `TodayBoard.tsx:50-93` `foldDone`
  (provider) beside the no-show fold; both read `isProvider` from `usePermissions` themselves, so `pages/Today.tsx` and
  `dashboard/WaitingList.tsx:215-224` pass nothing new.
- Labels: `AppointmentDialog.tsx:197-226`, `PreVisitPanel.tsx:125-173`, `pages/PatientHub.tsx:264` → `open_visit`.
- `pages/Encounter.tsx` — `PanelId`/`PANEL_ORDER`/`PANEL_ICONS` (`:72-85`), alias map in `isPanelId` (`:88`, `:107-110`),
  default panel (`:634`), `panelCounts` (`:657-663`), strip intake (`:775`), one `diagnosis` section replacing `:887-922`
  (intake card, complaint, signs-and-symptoms card, notes + *Save notes*, diagnosis card), Close labels (`:716-722`,
  `:575-584`, confirm `:1136-1140`), Services alert + `onOpenDiagnosis`, `ProcedureDialog` props
  (`diagnoses`, `earlierDiagnoses`, `required`, `onDiagnosisAdded`), *Visits* count = all rows.
- `components/encounters/visitSteps.ts`, `VisitSummaryCard.tsx:74-118, 178`, `findings/EncounterFindingsCard.tsx`
  (`kinds` prop, `aria-label` per card: *Search signs and symptoms* / *Search diagnoses*).
- `ProcedureDialog.tsx` — `DiagnosisPicker` block (new `components/encounters/DiagnosisPicker.tsx`: select + reminder +
  inline catalogue `Combobox` → `encountersApi.addDiagnosis`); quantity (`:240-245, 308, 513`).
- `VisitServicesCard.tsx` — *Tooth* (`toothWithSurfacesOf`, `components/dental/teeth.ts:161`; covered teeth via
  `p.dental.covered_teeth`; `useToothLabelMode`), *Linked to*, Alert (`:127-199`), cancel list (`:217-221`).
- `PatientVisitHistory.tsx` — keep the current row, *This visit* badge, `FileTrigger` per row + `DocumentUploadDialog`
  (`components/documents/DocumentUploadDialog.tsx:16-29`), `onCount(total)`; row = `Link` + sibling button (no nested
  interactive element).
- `pages/AdminOrg.tsx:190-203` toggle. `components/help/helpTopics.ts:35-42`, `public/locales/{en,ar}/help.json:157-219`.
- `public/locales/{en,ar}/translation.json` — `appointments.actions.start_visit` removed (en :449 / ar :461),
  `encounter.actions.complete` (:1223 / :1239), `encounter.complete_confirm` (:1232), `encounter.panels.diagnosis`,
  `panels.history` + `history.title` → *Visits* (:1412-1415 / :1428-1431), `history.this_visit`, `history.add_file`,
  `waiting.filters.open|closed`, `today.closed_visits_toggle`, `today.actions.close_visit`, `today.visit_closed`,
  `encounter.findings.signs_symptoms`, `encounter.procedure.for_diagnosis|tooth|linked_to|quantity_per_tooth`,
  `encounter.services.diagnosis_reminder(_required)`, `encounter.services.open_diagnosis`,
  `organization.services_need_diagnosis(_hint)`; `complaint`/`findings` panel keys removed.

## Tests (each seen red first)
**New server**: `tests/encounters/procedure-diagnosis.test.ts` (FR-010–013, two organisations, own scope vs Admin, audit
diff of `diagnosis_id`), `tests/encounters/procedure-quantity.test.ts` (FR-014), `tests/modules/organization-diagnosis-setting.test.ts`
(validator, Owner only, audited — copy `organization-voice.test.ts`).
**Changed server**: `tests/encounters/procedures.test.ts:32` (tooth 14 quantity 2 → quantity 1; quantity 2 moves to a
toothless row), `tests/billing/invoice-from-visit.test.ts:105-115` (crown keeps quantity 2 without `tooth_number`; billing
assertions unchanged), `tests/cli/demo-clinic.test.ts`, `tests/cli/demo-showcase.test.ts` (services carry `diagnosis_id`).
Run unchanged: `tests/architecture/{rls,tenant-tables,migrations,migration-safety,naming,layering,envelope}.test.ts`,
`tests/rbac/matrix.test.ts`, `tests/encounters/*`, `tests/billing/*` (per file), `tests/migrations/`.
**New client**: `test/components/encounters/DiagnosisPicker.test.tsx`, `ProcedureDialog.diagnosis.test.tsx`,
`test/pages/Encounter.051.test.tsx`, `test/pages/AdminOrg.diagnosis.test.tsx`, `test/components/appointments/useTodayActions.051.test.tsx`.
**Changed client**: `visitSteps.test.ts`, `VisitSummaryCard.test.tsx`, `EncounterFindingsCard.test.tsx`,
`PatientVisitHistory.test.tsx`, `ProcedureDialog.teeth.test.tsx` (line 95 total; quantity text), `VisitServicesCard.test.tsx`,
`WaitingTable.test.tsx:77`, `TodayCard.awaiting.test.tsx:157`, `pages/Today.test.tsx:215-248`, `ClinicDashboard.test.tsx:252-256`,
`AppointmentDialog.021.test.tsx:101-112`, `PreVisitPanel.test.tsx:114-205`, `pages/PatientHub.test.tsx:513`,
`pages/Appointments.test.tsx:198-199`, `pages/Encounter*.test.tsx` (panel names), `test/help/content.test.ts`.
**e2e**: `critical-path.spec.ts:191-197` *Open visit*; `:199-218` notes and finding in the Diagnosis section (`openPanel`
'diagnosis', label *Search diagnoses*); `:244-254` assert *For diagnosis* auto-picked; `:267-277` *Close visit*; `:368`
panel union. `arabic.spec.ts:106` `فتح الزيارة`, `:118-120` `إغلاق الزيارة`.

## Gate (AGENTS.md §3) and docs (§7)
Server: typecheck, lint, Jest per folder (encounters, modules, cli, billing per file, architecture per file, migrations,
rbac, locales); `node scripts/check-migration-safety.mjs`. Client: typecheck, lint, vitest shards 1–4, `build:check`.
e2e when the machine allows (else "not run" in the report). Numbers in `specs/051-doctor-visit-flow/quickstart.md` and the
status-report row. Docs: MVP v1.49, `phases.md`, `specs/README.md`, `docs/status-report.md`, `docs/todo-later.md`
(*051*: owner turns the setting on; NPHIES join table, FHIR `reasonReference`, grouped tooth rows, document counts later),
`CLAUDE.md` `# 051` block, `docs/user-stories-and-workflows{,.ar}.md` (US-DOC flows), help topics.

## Order and conflicts
After 045–050 merge (045 rewrites money in `ProcedureDialog`/`VisitServicesCard`/`Encounter.tsx`; 046 owns the reopen
mark). Run the conflict check (AGENTS.md §2). 052 (send bills) follows and builds on the Services billing slot and the
row actions; shared assumption: *Close visit* = `POST /encounters/:id/complete`.

## Complexity Tracking
None — no new dependency, table, route or permission. Size **M–L**: one additive migration, ~10 server files, ~25 client
files, ~6 new and ~20 changed test files, 2 e2e specs.
