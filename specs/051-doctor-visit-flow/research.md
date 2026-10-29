# G3 — The doctor's side of the visit (clinic feedback 2026-10-27, points 1–8)

Design brief only — nothing built, run or changed. Read on `master` 1083624 and on the unmerged `clinic_system-046`
(dce7103, MVP v1.44); line numbers are `master`'s.

## Context that shapes every point

- **The doctor's waiting list** is the clinic dashboard's waiting room (`ClinicDashboard.tsx:90` → `WaitingList.tsx:215-224`):
  the 041 table by default (`WaitingTable.tsx`), cards for the rest. `/today` (`TodayBoard.tsx`) shows the same cards, one
  column per doctor. Every action on both comes from one hook, `useTodayActions.tsx:70-307`.
- **Doctors have own scope** for encounters (read, update, record findings) and full Documents Upload
  (`permissions.ts:66-70, 114-115`). Only providers start or complete a visit (§9 rule 8); reopening needs full scope, so
  only the Owner or Admin can (§9 rule 9; `encounter.service.ts:414-424`).
- **046** keeps the appointment Completed on a reopen and records `reopened_at` / `reopened_by` (new §9 rule 25). It also
  edits `useTodayActions`, `Encounter.tsx` and `PatientVisitHistory.tsx`, so build after 046 and 045 (three-decimal money,
  which also touches the visit pages) are merged.
- **Completing a visit** (`encounter.service.ts:366-389`) completes the appointment (§9 rule 4; under 046 only the first
  time), runs the billing hook (a draft invoice or a no-charge reason, §12 rules 13 and 27), and refuses an empty visit.
- **Billing makes one invoice line per procedure** (`invoice.service.ts:157-160`), with its `quantity` and its single
  `tooth_number`.

## 1. *Start visit* → *Open visit*, kept after the doctor has finished

**Clinic's words:** on the doctor board, rename *Start visit* to *Open visit* and keep it visible after the patient's
procedures are finished.

**What exists:** *Start visit* shows for Checked-in, and for In-progress without an encounter
(`useTodayActions.tsx:97-98`); it starts the visit or resumes an open one on a 409 (`startVisit.ts:9-17`). *Open visit*
shows only while the encounter is in progress (`:99-100, 230-231`). A completed card moves to *Done* (`todayGroups.ts:17`):
it keeps the encounter id (`appointment.today.ts:121-128`) but has no visit button, only invoice, follow-up and file
actions (`useTodayActions.tsx:240-245`). The same labels are in `AppointmentDialog.tsx:178, 199-203`, `PatientHub.tsx:264`
and `PreVisitPanel.tsx:165-171`. §8 rule 27 names both labels; §8 rule 22 gives no visit button while Awaiting payment.

**Gap:** two labels for one action, and no way back to a finished visit from the list.

**Design (client only):** one *Open visit* (`فتح الزيارة`), one label key everywhere. Checked-in → start or resume;
In-progress → open; Completed → open the page read-only (upload, follow-up and *Treatment finished* still work). Not
offered while Awaiting payment (rule 22, 046 early arrivals) or on a cancelled visit. **Conflict:** only §8 rule 27's label.

**D1 — *Open visit* on a checked-in patient:** (a) **recommended** — start the visit and its timer exactly as *Start
visit* does now; (b) show a preview and start on a second click — an extra click that §6a forbids.

## 2. *Close visit* and *Show closed visits*

**Clinic's words:** add *Close visit* for when the doctor has finished, and a button to show closed visits when needed.
**What exists:** visits are completed only on the visit page — the header (`Encounter.tsx:715-720`), Services
(`:577-582`) and the Summary card — after a confirmation (`:1126-1139`). The table's default filter *All* includes *Done*
(`WaitingTable.tsx:21-22, 74`), which also has its own filter. The cards fold only No-show / Cancelled
(`TodayBoard.tsx:27, 79-91`). *Treatment finished* (`انتهى العلاج`) already means "close the case" (§9 rule 24).

**D2 — what *Close visit* means:**
- (a) **Recommended:** the existing Complete (`POST /encounters/:id/complete`), renamed and also on the row. No new state;
  billing, no-charge and 046 behave as today.
- (b) A doctor-side "done" mark, completed later — nobody else may complete (§9 rule 8), it adds a §18 state, and it
  delays the invoice draft.
- (c) Hide the row only — the visit stays in progress and is never billed.

**Design for (a):**
- **On the list:** *Close visit* on In-progress rows for providers (own, or full update scope), with the page's
  confirmation: "Close this visit? It is completed and its invoice goes to reception." Server unchanged; an empty visit
  is refused with the existing message.
- **On the page:** *Complete visit* / `إكمال الزيارة` becomes *Close visit* / `إغلاق الزيارة`; the status stays *Completed*.
- **Show closed visits (providers only):** the table opens on a new *Open* filter (awaiting payment, waiting, in chair)
  beside *Closed visits (n)* and *All*. The cards and `/today` fold *Done* behind *Show closed visits (n)*. Reception
  keeps *All*, because its payment actions live on *Done* rows (the billing agent's hand-off).

**Conflict:** a doctor cannot reopen a closed visit (§9 rule 9; 046 rule 25). **D3 — who may reopen:**
- (a) **Recommended:** keep the Owner or Admin; the doctor reads, uploads and edits the follow-up via *Open visit*.
- (b) The doctor reopens their own visit the same day while its invoice is a draft — H1 and H4 (§20, §9 rule 9, billing);
  its own feature.

## 3. One *Diagnosis* page: complaint, signs and symptoms, notes, diagnosis

**Clinic's words:** merge the chief complaint, signs and symptoms, notes and diagnosis into one page opened from a
*Diagnosis* button. **What exists:** the sections run `history, complaint, findings, procedures, chart, …` (`Encounter.tsx:71-72`).
*Complaint and notes* holds the intake card, complaint, clinical and examination notes and *Save notes* (`:885-908`).
*Diagnosis* (`findings`) is `EncounterFindingsCard`: four kinds in one list with a kind filter and chart suggestions
(`EncounterFindingsCard.tsx:17, 244-311`). An open visit and the strip's intake button both start on *Complaint*
(`Encounter.tsx:633, 773`). Marks: `visitSteps.ts:5-7, 25-35`; §9 rule 16 lists both sections.

**Design:** one section `diagnosis` (*Diagnosis* / `التشخيص`), in the clinic's order:
1. Intake, as a compact line with *Record* / *Edit*.
2. Chief complaint.
3. **Signs and symptoms:** `EncounterFindingsCard` with a new `kinds={['symptom','sign']}` (limits search, groups and free
   text). Assistants write only here (§9 rule 14).
4. Clinical and examination notes, one *Save notes*; the unsaved-notes guard (rule 10) stays.
5. **Diagnosis:** the same card with `kinds={['diagnosis','chronic_condition']}` and the chart suggestions.

Marked when at least one diagnosis-kind finding exists; the count is all findings. An open visit starts here.
`?panel=complaint|findings` become aliases; `onRecordIntake` and `VisitSummaryCard`'s *Go to* follow. Help topics
`record_complaint_notes` + `record_findings` merge into `record_diagnosis` (`helpTopics.ts:36-37`, help.json).

**Conflicts:** amend §9 rule 16 (sections, marks). Fix the drift too: the spec still says "two rows" of earlier visits
(v1.33); the code made them a section on 2026-10-23.

## 4 and 5. No service before a diagnosis; each service linked to it; a reminder when the page is empty

**Clinic's words:** services cannot be added before the diagnosis; each added service must be linked to the diagnosis;
show a reminder when the diagnosis page is empty.

**What exists:** `addProcedure` only checks the visit is editable (`encounter.service.ts:681-754`). Nothing links a
service to a diagnosis — not `Procedure`, `TreatmentPlan` or `PlannedProcedure` (`schema.prisma:1356-1402`). 018 is soft
("steps never block Complete visit"; summary warning `no_diagnosis`, `summaryWarnings.ts:29`). No FHIR `reasonReference`.

**Web check:**
- A diagnosis is a required record element ([AAPD](https://www.aapd.org/assets/1/7/G_Recordkeeping1.PDF)).
- Dental EHRs have no standard diagnosis→procedure link ([PMC4081750](https://pmc.ncbi.nlm.nih.gov/articles/PMC4081750));
  usability is the barrier ([PMC9859293](https://pmc.ncbi.nlm.nih.gov/articles/PMC9859293)).
- The ADA claim form: ≤4 diagnosis pointers per line, primary first, payer-situational
  ([LDH](https://www.ldh.la.gov/assets/medicaid/PC-PM/3.31.21/AppendixC-DentalClaimForm-Instructions-033121-PC.pdf),
  [SD](https://dss.sd.gov/docs/medicaid/providers/billingmanuals/Dental/Dental_Claim_Instructions_Explanation_of_Benefits_Predeterminations_and_Appeals.pdf)).
- FHIR R4 `Claim.item.diagnosisSequence` is a list ([HL7](https://www.hl7.org/fhir/R4/claim-example-oral-orthoplan.json.html)).
- NPHIES requirements: unconfirmed.

**Why not a rule for every clinic:** 28 server test files, `cli/demo-clinic.ts:289`, `cli/demo/showcase.ts:293-371` and
e2e `critical-path.spec.ts:245-248` add services without a diagnosis, and dermatology would be forced too.

**D4 — how strict:**
- (a) **Recommended:** a clinic setting `Organization.services_need_diagnosis`, default false, which this clinic's Owner
  turns on (`AdminOrg.tsx`). On: a new service without a diagnosis → 409 `procedure.diagnosis_required`. Off: linking is
  offered and reminded. No data step.
- (b) Always required — breaks the tests, demo and e2e, and binds every clinic.
- (c) Client only — rejected: the API enforces every rule.

**D5 — the link's shape:**
- (a) **Recommended:** `procedures.diagnosis_id`, nullable FK + index. Already under row-level security and exported, the
  audit diff shows it, and it fits per-tooth services (point 7).
- (b) A `procedure_diagnoses` join table with 1–4 links (ADA/FHIR) — needs RLS, a trigger, a tenant-tables class and
  audit snapshot work. Pick it if NPHIES claims come within the year; (a) → (b) later is an additive table plus a copy
  step (H5).

**D6 — what a service may link to:** (a) **recommended** — any diagnosis-kind finding of the same patient from a
non-cancelled visit, this one listed first (root-canal stage 2 links stage 1's diagnosis); (b) this visit's only, so the
doctor re-diagnoses every visit.

**Design:**
- **Server:** `diagnosis_id` on create and update; 422 `procedure.diagnosis_invalid` for another patient, another kind, a
  deleted finding or a cancelled visit. Setting on: required on create; an update may change it but not clear it; a
  status-only cancel is free. Removing a linked diagnosis → 409 `diagnosis.linked_to_service`, naming the services.
  Optional FHIR `Procedure.reasonReference`.
- **Migration (additive):** `procedures.diagnosis_id`, `organizations.services_need_diagnosis`, the §19 index.
- **Client:** `ProcedureDialog` gets a **For diagnosis** select that auto-picks the diagnosis covering the tooth, else the
  only one (zero extra clicks in e2e). With no diagnosis: the reminder, *Open Diagnosis*, and an inline *Add diagnosis*
  catalogue search (recorded first, then linked — §6a). The Services table shows *Linked to*. An Alert on the Services
  section and on *Add service* names what is still empty, with *Open Diagnosis*. *Treat* on the chart and *Record* from a
  plan use the same dialog.

**Conflicts:** one exception to rule 16's "never blocking" — creating a service. *Close visit* keeps only the empty-visit
rule (a visit with services always has a diagnosis).

## 6. *Previous visits* → *Visits*: all of them, with an upload icon per visit

**Clinic's words:** rename "Previous visits" to "Visits"; show all visits including the first one, with an icon on each
to upload a photo or X-ray to that visit. **What exists:** *Earlier visits* / `الزيارات السابقة` (en `translation.json:1368-1371`, ar `:1384-1387`). **The current
visit is filtered out** (`PatientVisitHistory.tsx:47-48, 67`), so a first visit shows "No earlier visits". The reader's
scope applies — a doctor sees only their own visits (`encounter.service.ts:124-127`; §20). Uploads to any non-cancelled
visit are allowed (`document.service.ts:67-75`); `DocumentUploadDialog` takes `encounterId`, `defaultCategory` and
`initialFiles` (`:16-29`). Uploading to an earlier visit now takes 4 clicks and leaves the current one.

**Design (client):** *Visits* / `الزيارات`; *This visit* first with a badge, then by date, same paging. Each
non-cancelled row gets a `FileTrigger` *Add photo or X-ray* (Documents Upload) that opens the dialog with that visit and
X-ray preset (DICOM → X-ray): 3 clicks (icon → file → *Upload*), staying on the visit. Optional: server
`counts.documents` per row, shown as a paperclip count.

**D7 — "including the first one":** (a) **recommended** — this visit, now hidden; (b) other doctors' visits too — changes
§20 own scope and patient privacy (H1); not proposed.

## 7. Quantity follows the number of teeth

**Clinic's words:** when adding services, the number of teeth selected sets the quantity. **What exists:** since 2026-10-23, several teeth save one procedure per tooth (`ProcedureDialog.tsx:221-223, 332-345`).
Each takes the typed quantity (`:308`), so 3 teeth × quantity 2 = 6 units; the total reads per-tooth × teeth (`:245, 643`).
The box is free (`:513`); the server checks an integer ≥ 1 (`encounter.validator.ts:193`).

**D8 — rows per tooth, or one row with several teeth:**
- (a) **Recommended:** one procedure per tooth; the box becomes *Quantity: N (one per tooth)*; each row is quantity 1, so
  the total is N × price. Server: a new procedure with a tooth and a non-spanning kind must be quantity 1 (422
  `procedure.quantity_per_tooth`); old rows keep theirs. Spanning work (bridge, denture, bar — `covered_teeth`) keeps a
  free quantity, default 1. This matches one-tooth-per-claim-line, the chart, plans and per-line credit notes. **Not H4.**
- (b) One procedure with `tooth_numbers[]` and quantity N. **H4** — invoice items, the printed invoice, e-invoice lines,
  credit notes, the dental hooks (`ToothProcedure` is 1:1) and plan links all change. Large.
- (c) (a) plus a nullable `procedures.batch_id`, so the list shows one grouped row ("Filling × 3 — 14, 15, 16") that
  expands. Display only; later.

## 8. Teeth in the services list

**Clinic's words:** add the selected tooth numbers to each service's details in the services list. **What exists:** the
Services table shows name, quantity, total and status, no tooth (`VisitServicesCard.tsx:145-179`);
the summary card already shows it (`VisitSummaryCard.tsx:143`).

**Design:** a **Tooth** column via `toothWithSurfacesOf(p.tooth_number, p.tooth_surface, labelMode)` (043 rule and its
architecture test); covered teeth for spanning work; "—" without a tooth; the same in the cancel-selected list.
**Lane 1** — it only shows stored fields; can ship now.

## Spec amendment outline (next version after 046/047, e.g. v1.45–v1.46)

- **§8 rules 18 and 27:** providers' waiting room opens on *Open* (+ *Closed visits (n)*, *All*), cards fold *Done*; the
  action is *Open visit* (start/resume, open, read a completed visit); *Close visit* = §9 complete with confirmation; the
  rule 22 exception stays.
- **§9 rule 16:** *Visits* (all visits the reader may see, this one marked, *Add photo or X-ray* per row) and *Diagnosis*
  (intake, complaint, signs and symptoms, notes, diagnoses); new marks; fix the two-row drift.
- **New fields:** Procedure `diagnosis_id` (§9), `Organization.services_need_diagnosis` (§5), index on
  `procedures(diagnosis_id)` (§19).
- **New rules:** §9 rule 26 — services and diagnoses (checks, setting, refusal keys, removal guard, reminder, earlier
  diagnoses); §9 rule 27 — one procedure per tooth, quantity 1, spanning exception.
- **§21:** a linked diagnosis removed; planned work continued on a later visit. **§22:** the new cases. **§20:** no new
  pair (the setting is Organization update).

## Lane and size (AGENTS.md §0)

- **Lane 3, owner first:** H1 — new rules, field and setting, changed §8/§9 screens. Only D8 (b) or D3 (b) would add H4.
  After "go", build as Lane 2 features. **Point 8 is Lane 1** on its own.
- **Feature A** (points 1, 2, 3, 6, client part of 7): medium — about 15–20 client files, locales, e2e labels; no
  migration.
- **Feature B** (points 4, 5, server part of 7): medium — one additive migration, the encounter module, the setting, the
  dialog, about 10 test files.

## Ordered task list

**Lane 1 now (point 8):** 1. Red test — `VisitServicesCard` shows the tooth with surfaces, covered teeth for spanning
work, "—" without a tooth. 2. Column + en/ar keys; client gate; merge.

**Feature A — doctor's visit flow** (after 045 and 046; D1, D2, D3, D7, D8a)
3. Spec: §8 rules 18 and 27, §9 rule 16 (with the drift fix).
4. Red tests, list: `useTodayActions` — *Open visit* on checked-in / in-progress / completed, none while awaiting payment
   or cancelled; *Close visit* for providers on in-progress, confirmation calls complete. `WaitingTable` — *Open* default
   for providers with the closed count, *All* for reception. `TodayBoard` — folds *Done* for providers.
5. Red tests, page: `Encounter` — one ordered diagnosis section, the aliases, intake from the strip; `visitSteps` mark;
   `EncounterFindingsCard` `kinds`; `PatientVisitHistory` — *This visit*, upload icon presetting visit and X-ray;
   `ProcedureDialog` — quantity locked per tooth.
6. Build: `useTodayActions`, `WaitingTable`/`WaitingList`, `TodayBoard`, `Encounter.tsx`, `visitSteps`,
   `summaryWarnings`, `VisitSummaryCard`, `EncounterFindingsCard`, `PatientVisitHistory`, `ProcedureDialog`, the labels
   in `AppointmentDialog`/`PatientHub`/`PreVisitPanel`, help.
7. en/ar keys (*Open visit*, *Close visit* `إغلاق الزيارة`, *Visits* `الزيارات`, *Closed visits*, *Add photo or X-ray*);
   e2e `critical-path.spec.ts:189` *Open visit*, `:208` diagnosis panel, `:267` *Close visit*.
8. Optional: server `counts.documents` on the encounter list, with its test.
9. Full client gate (e2e if the machine allows); docs (phases, status report, CLAUDE.md block); merge.

**Feature B — services tied to a diagnosis** (after A; D4, D5, D6, D8a)
10. Spec: §9 rules 26–27, §5, §19, §21, §22.
11. Red server tests (`tests/encounters/procedure-diagnosis.test.ts`): valid link / another patient / another kind /
    deleted / cancelled visit / other organisation; setting on → 409, off → 201; earlier diagnosis allowed; an update
    cannot clear the link; cancel free; removing a linked diagnosis → 409, allowed once the service is cancelled;
    `quantity_per_tooth`; `diagnosis_id` in the audit diff; the setting change audited.
12. Server: migration (additive; check-migration-safety), Prisma, validator, service, repository, the setting's
    validator, optional FHIR `reasonReference`.
13. Red client tests, then build: the picker (auto-pick, required when on, inline *Add diagnosis*, *Open Diagnosis*),
    the Services reminder and *Linked to*, the `AdminOrg` toggle, the `FindingRow` refusal message.
14. Full gate + e2e step 15 with the auto-picked link; the owner turns the setting on. Coordinate with the billing
    agent: *Close visit* drafts the invoice as before; reception keeps its *Done* rows.
