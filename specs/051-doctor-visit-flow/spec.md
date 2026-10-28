# Feature Specification: Doctor's Visit Flow (clinic feedback 2026-10-27, G3 points 1–8)

**Feature Branch**: `051-doctor-visit-flow` | **Created**: 2026-10-28

**Status**: Draft — AGENTS.md Lane 3 (H1: new rules, a field, a setting, changed §8/§9 screens). The owner's decisions of
2026-10-28 are final ("go" given); merge only after the owner's "merge". MVP spec **v1.49** (see `mvp-amendment.md`).

**Input**: design brief `feedback-briefs-2026-10-28/g3-doctor-visit.md` (D1–D8), owner decisions below. Code read on
`clinic_system-047` (master 1083624 + 046 dce7103 + 047 ce8f70d); every `file:line` below is that tree's.
**Implements**: MVP §8 rules 18 and 27, §9 rules 8, 10, 16, 21 and new rules 26–27, §5 Organization, §19, §20 notes,
§21 Encounter, §22 steps 9/11/14/16. **phases.md**: new item *Doctor's visit flow (clinic feedback 2026-10-27, G3)*.

## Owner decisions (2026-10-28, final)

- **D1** *Open visit* replaces *Start visit*: one button that starts or resumes the visit, opens an in-progress one and
  opens a completed one read-only; it stays visible after the doctor's procedures; still hidden while Awaiting payment.
- **D2** *Close visit* (`إغلاق الزيارة`) = today's *Complete visit* renamed (`POST /encounters/:id/complete`, no new state),
  also on the doctor's row; the doctor's waiting room opens on an *Open* filter with *Closed visits (n)*.
  It stays clearly apart from *Treatment finished* (§9 rule 24). **D3** reopening stays Owner/Admin (§9 rules 9, 25).
- **Diagnosis**: one *Diagnosis* section — intake, chief complaint, signs and symptoms, notes, diagnoses — built from
  `EncounterFindingsCard` with a `kinds` prop; old `?panel=complaint|findings` links keep working.
- **D4** clinic setting `services_need_diagnosis` (off by default; the owner's clinic turns it on). **D5** one nullable
  `procedures.diagnosis_id`. **D6** a service may link a diagnosis of this patient from this visit or an earlier one.
- **D7** *Visits* (was *Earlier visits*) lists every visit the reader may see, this one included, with an upload icon per visit.
- **D8** one procedure per selected tooth, quantity 1 each, shown "N (one per tooth)"; server: quantity 1 when a tooth is set.
- Teeth shown on each row of the Services list (the Lane 1 part). Fix the §9 rule 16 drift (*two rows* of earlier visits).

**Next feature (052)** adds *Send cash bill / Send insurance bill* while the visit stays open. 051 does not build them; it
keeps *Close visit* = complete (draft invoice as §12 rules 13/27), keeps the Services billing slot
(`Encounter.tsx:575-602`, `data-testid="visit-services-billing"`) as an action row 052 extends, and never assumes an open
visit has no invoice.

## User Scenarios & Testing

### User Story 1 — One *Open visit* button (P1)
The doctor sees a checked-in patient on the waiting room and presses *Open visit*: the visit starts (timer runs) and opens
on *Diagnosis*. Later the same button reopens the visit page; after *Close visit* the row moves to *Closed visits* and
*Open visit* still opens the page read-only (upload, follow-up and *Treatment finished* still work).
**Why**: two labels for one action today (`useTodayActions.tsx:100-103, 248-249`), no way back from the list to a
finished visit. **Independent test**: the table/card actions per status.
1. **Given** a checked-in appointment of the doctor, **When** *Open visit*, **Then** the visit is created (or the open one
   resumed on 409, `startVisit.ts:9-17`) and the page opens — one click, as *Start visit* did.
2. **Given** an in-progress visit, **Then** *Open visit* navigates to it; **Given** a completed one, **Then** it opens read-only.
3. **Given** Awaiting payment (§8 rule 22, 046 rule 28) or a cancelled appointment, **Then** no *Open visit*.
4. The same label everywhere: `AppointmentDialog.tsx:221-226`, `PreVisitPanel.tsx:162-173`, `PatientHub.tsx:264`.

### User Story 2 — *Close visit* on the page and the row; closed visits folded (P1)
**Why**: the doctor finishes from the list and wants it uncluttered, but reachable. **Independent test**: row confirm → complete.
1. **Given** an in-progress visit of the doctor (or any, with full Encounters Update), **When** *Close visit* on the row and
   *Confirm*, **Then** `POST /encounters/:id/complete` runs (billing draft, no-charge reason, 046 rules unchanged) and the
   row moves to *Closed visits*. An empty visit is refused with the existing `errors.encounter_empty` toast.
2. **Given** a provider, **Then** the table opens on *Open* (awaiting payment, waiting, in chair) beside *Closed visits (n)*
   and *All*; the cards and `/today` fold *Done* behind *Show closed visits (n)*. **Given** reception, **Then** *All* as today.
3. The page's *Complete visit* (`Encounter.tsx:716-722`, `:578-583`, `VisitSummaryCard.tsx:178`) reads *Close visit*; the
   confirmation says the treatment case stays open unless *Treatment finished* is switched on. The status stays *Completed*.
4. **Given** a doctor (own scope), **Then** no *Reopen* (§9 rule 9); Owner/Admin keep it (`Encounter.tsx:851-857`).

### User Story 3 — One *Diagnosis* section (P1)
**Why**: the clinic writes complaint, signs, notes and diagnosis on one page. **Independent test**: section order and aliases.
1. **Given** an open visit, **Then** it opens on *Diagnosis*: intake card, chief complaint, *Signs and symptoms*
   (`EncounterFindingsCard kinds={['symptom','sign']}`), clinical + examination notes with one *Save notes*, *Diagnosis*
   (`kinds={['diagnosis','chronic_condition']}` with the chart suggestions). Unsaved-notes guard kept (§9 rule 10).
2. **Given** `?panel=complaint` or `?panel=findings`, **Then** *Diagnosis* opens; the strip's intake button opens it too.
3. **Given** an assistant, **Then** she writes signs and symptoms only; the diagnosis card is read-only (§9 rule 14).
4. The section is marked done with at least one diagnosis-kind finding; its count is all findings.

### User Story 4 — Services tied to a diagnosis (P1)
**Why**: a diagnosis is a required record element; each service names its reason (brief §4–5). **Test**: link checks, auto-pick.
1. **Given** a visit with one diagnosis on tooth 30, **When** *Add service* on tooth 30, **Then** *For diagnosis* is
   pre-picked (zero extra clicks) and the service saves with `diagnosis_id`; the Services list shows *Linked to*.
2. **Given** `services_need_diagnosis` on and no diagnosis, **Then** the dialog shows the reminder, *Open Diagnosis* and an
   inline *Add diagnosis*; the server refuses a new service without a link (400, field `diagnosis_id`).
3. **Given** a root-canal stage 2, **Then** stage 1's diagnosis from an earlier visit is offered (this visit's first).
4. **Given** a diagnosis linked to a live service, **When** removed, **Then** 409 naming the services; allowed after they are cancelled.

### User Story 5 — *Visits* with an upload per visit (P2) — independent test: `PatientVisitHistory` rows and icon
1. **Given** a patient's first visit, **Then** *Visits (1)* lists it as *This visit* (today: "No earlier visits",
   `PatientVisitHistory.tsx:48-49, 68`). Other visits follow by date, 20 a page, the reader's scope applying.
2. **Given** Documents Upload and a non-cancelled row, **When** its *Add photo or X-ray* icon → a file → *Upload*, **Then** the
   file is filed to that visit (`DocumentUploadDialog` `encounterId`, category X-ray) without leaving the current visit.

### User Story 6 — Quantity follows the teeth; teeth on each row (P2)
1. **Given** teeth 14, 15, 16 and a filling, **Then** the box reads *Quantity: 3 (one per tooth)*; three procedures of
   quantity 1 are saved (today 3 × typed 2 = 6 units, `ProcedureDialog.tsx:221-223, 308, 332-345`).
2. **Given** a tooth and quantity 2 sent to the API (non-spanning kind), **Then** 400 field `quantity` `errors.quantity_per_tooth`;
   spanning work (`COVERED_TEETH_KINDS`, `shared/dental-rules.ts:228`) and toothless services keep a free quantity.
3. The Services table has a *Tooth* column — `toothWithSurfacesOf` in the reader's notation, covered teeth for spanning
   work, "—" without a tooth — also in the *Cancel selected* list (`VisitServicesCard.tsx:145-180, 217-221`).

### Edge Cases
- Linked diagnosis's visit cancelled later → the link stays (history), it is no longer offered or accepted for new links.
- Setting turned on with older unlinked services → they stay; an edit may change a link but not clear it; a cancel is free.
- Doctor (own scope) cannot see another doctor's earlier diagnosis → not listed, refused if sent; records one on this visit.
- Several teeth with one diagnosis → every per-tooth service gets the same `diagnosis_id`.
- Older rows with a tooth and quantity > 1 → kept; an edit that keeps both is accepted.
- *Close visit* from the row with notes typed on an open page elsewhere → only saved values count (the row has no drafts).
- Closing a reopened visit → 046 rule 25 (the appointment stays Completed). Setting off: an empty Diagnosis is a soft reminder.

## Requirements

### Functional Requirements
- **FR-001** One label key `appointments.actions.open_visit` for start, resume and open; `start_visit` removed (en :449,
  ar :461). Shown: Checked-in and In-progress-without-encounter → start/resume (providers, rule 8,
  `useTodayActions.tsx:100-101`); encounter In-progress → open (`:102-103`); appointment Completed with an encounter → open
  read-only (Encounters Read with its scope). Never while Awaiting payment, never on a cancelled visit or another day's board.
- **FR-002** *Close visit* on the row (`useTodayActions`, table and cards): encounter In-progress, `isProvider`, Encounters
  Update and (own or full scope); a kit `Modal` confirmation; `encountersApi.complete`; toast; board refresh. Server unchanged.
- **FR-003** Providers' waiting table filters `open | closed | all`, default `open` (`WaitingTable.tsx:21-22, 74`);
  reception keeps `all | awaiting_payment | waiting | in_chair | done`. `TodayBoard` `GroupList` folds `done` for providers
  behind *Show closed visits (n)* (pattern of `TodayBoard.tsx:79-91`).
- **FR-004** Page labels: `encounter.actions.complete` → *Close visit* / `إغلاق الزيارة`; `encounter.complete_confirm` names
  the invoice and *Treatment finished*; `encounter.services.invoice_on_complete` says "when the visit is closed";
  server `errors.encounter_empty` "…before closing the visit".
- **FR-005** Sections `history, diagnosis, procedures, chart, skin, perio, plan, documents, summary` (`Encounter.tsx:72-73`);
  `diagnosis` holds FR-006; aliases `complaint`, `findings` → `diagnosis`; default panel `diagnosis` for an open visit
  (`:634`); strip intake → `diagnosis` (`:775`); `VisitSummaryCard` *Go to* rows → `diagnosis`.
- **FR-006** `EncounterFindingsCard` prop `kinds` (default all four): limits the kind filter, search, groups, free-text
  kind and suggestions (`EncounterFindingsCard.tsx:17-20, 56, 128, 200`).
- **FR-007** `visitSteps` StepId `diagnosis | chart | procedures | plan | summary`; `diagnosis` done = a finding of kind
  `diagnosis` (`visitSteps.ts:5-7, 25-35`). Summary warnings unchanged (soft; `summaryWarnings.ts:25-37`).
- **FR-008** Help: `record_complaint_notes` + `record_findings` → `record_diagnosis` (`helpTopics.ts:36-37`, help.json en/ar,
  related links); `open_visit` and `complete_visit` texts follow the new labels (ids kept).
- **FR-009** Migration: `procedures.diagnosis_id UUID NULL` FK → `diagnoses(id)` ON DELETE SET NULL + index;
  `organizations.services_need_diagnosis BOOLEAN NOT NULL DEFAULT false`. Additive, no data step.
- **FR-010** `POST /encounters/:id/procedures` and `PUT /procedures/:id` accept `diagnosis_id` (uuid or null). Valid only
  when the finding exists in the organisation, is not deleted, is of kind `diagnosis`, belongs to the visit's patient, its
  visit is not cancelled, and — for an own-scope caller — is on this visit or one of their visits; else 400 field
  `diagnosis_id` `errors.diagnosis_link_invalid`.
- **FR-011** Setting on: a new procedure without `diagnosis_id` → 400 field `diagnosis_id` `errors.procedure_diagnosis_required`;
  an update may change but not clear it; a status-only cancel is free (`encounter.service.ts:790`). Setting off: optional.
- **FR-012** `DELETE /diagnoses/:id` of a finding linked by a non-cancelled procedure → 409
  `errors.diagnosis_linked_to_service` with `{ services: [names] }` (`removeDiagnosis`, `:590-597`).
- **FR-013** `GET /encounters/:id` adds `services_need_diagnosis` and, for an In-progress visit, `earlier_diagnoses`
  (the patient's diagnosis-kind findings of other non-cancelled visits within the reader's Encounters Read scope, newest
  first, at most 50: id, code, name, name_ar, tooth_numbers, encounter id/number/date); procedures carry `diagnosis`
  (id, code, name, name_ar, encounter_id). Doctors have no Organization Read (`permissions.ts:48`), hence on the visit.
- **FR-014** Quantity: a new procedure with `tooth_number` and a kind not in `COVERED_TEETH_KINDS` must have quantity 1;
  an update must not raise a toothed row above 1 nor set a tooth on a row above 1; older rows keep theirs (§9 rule 27).
- **FR-015** `ProcedureDialog`: *For diagnosis* select (this visit's diagnoses first, then `earlier_diagnoses`), auto-picked:
  the one whose teeth include the first chosen tooth, else this visit's only one, else the only one; required when the
  setting is on; with none — the reminder, *Open Diagnosis* and inline *Add diagnosis* (catalogue search, recorded first,
  then picked). Quantity locked per FR-014; each per-tooth save sends quantity 1 and the same `diagnosis_id`.
- **FR-016** `VisitServicesCard`: *Tooth* and *Linked to* columns; an Alert on the Services section when the visit has
  no diagnosis (warning when the setting is on, info otherwise) with *Open Diagnosis*.
- **FR-017** *Visits* section (`encounter.panels.history`, `encounter.history.title` → *Visits* / `الزيارات`): this visit
  first with a *This visit* badge, then the rest; count = all rows the reader sees; each row a link plus, outside the link,
  a `FileTrigger` *Add photo or X-ray* (Documents Upload, non-cancelled row) opening `DocumentUploadDialog` with
  `encounterId`, `defaultCategory: 'xray'`, `initialFiles`.
- **FR-018** `AdminOrg` toggle *Services need a diagnosis* (Organization Write, Owner) beside voice dictation
  (`AdminOrg.tsx:190-203`); `organization.constants.ts:14-16`, `organization.validator.ts:34`, `api/organizations.ts:19-38`.
- **FR-019** Demo CLIs link their services to the diagnoses they already record (`demo-clinic.ts:284-289`,
  `demo/showcase.ts:279-295, 364-371`), so the demo shows *Linked to* (AGENTS.md §9).

### Key Entities
- **Procedure** + `diagnosis_id` (→ Diagnosis, optional). **Organization** + `services_need_diagnosis` (Boolean, false).

## Click count — the doctor's main path (`docs/rules.md` §6a; clicks, typing excluded)

| Path | Today (047) | 051 |
|---|---|---|
| Row → notes saved → diagnosis picked → service on a tooth → visit finished | 11 (*Start* 1, *Save notes* 1, *Diagnosis* tab 1, pick 1, *Services* 1, *Add* 1, service 2, *Save* 1, *Complete* 1, *Confirm* 1) | 10 (no tab switch between notes and diagnosis; link auto-picked: 0) |
| Close a visit from the waiting room | 3 (open, *Complete*, *Confirm*) | 2 (*Close visit*, *Confirm*) |
| Back to a finished visit from the list | 3 (patient file, Visits tab, row) | 2 (*Closed visits*, *Open visit*) |
| X-ray to an earlier visit | 5 and the doctor leaves this visit | 4 (*Visits*, icon, file, *Upload*), stays on the visit |
| Setting on, no diagnosis yet, from *Add service* | refused only by habit | +2 (inline *Add diagnosis*: search, pick) |

## Success Criteria
- **SC-001** Every FR has a test seen red on the 047 tree (or the merge base) and green after.
- **SC-002** With the setting on, no new service can be saved through the API without a valid diagnosis link.
- **SC-003** 3 teeth always bill 3 units; no new toothed non-spanning procedure has quantity > 1.
- **SC-004** The critical-path e2e runs with *Open visit*, the Diagnosis section, an auto-picked link and *Close visit*.

## Assumptions
- Builds after 045–050 are merged (045 also edits `ProcedureDialog`/`VisitServicesCard` totals); §9 rule numbers 26–27
  are the next free ones then — renumber if 048–050 took them.
- Only kind `diagnosis` is linkable (a chronic condition is patient history, not a service's reason).
- Codebase convention: refusals are 400 field errors / 409 conflicts (no 422 is used); the brief's 422/409 keys map to FR-010/011/014.
- No new route, permission pair or audit entry: links ride the existing audited procedure writes; the setting rides the
  audited organisation update. FHIR `reasonReference`, a `procedure_diagnoses` join (NPHIES), `counts.documents` per visit
  and grouped per-tooth rows (D8 c) are out of scope (docs/todo-later.md).
