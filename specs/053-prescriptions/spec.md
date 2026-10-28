# Feature Specification: Prescriptions — phase 1 (1a core, 1b prescribing speed)

**Feature Branch**: `053-prescriptions` (from `master` after 048–052; phase 1a may merge on its own first — tasks.md)

**Created**: 2026-10-28

**Status**: Spec. AGENTS.md Lane 3 — H1 (new module, permissions, screens, spec §), H4 (a numbered clinical document),
H3 (support-session deny list), H5 (1b backfills `patients.allergy_status`). Owner "go" 2026-10-28 for phase 1 (1a + 1b);
pharmacy sending is phase 2 and **not** in this feature.

**Input**: design brief `feedback-briefs-2026-10-28/g5-prescriptions.md` (clinic feedback 2026-10-28), decisions D1–D9 and
D11 as recommended there. Implements **MVP §28 *Prescriptions*** (new, amendment **v1.51**, text in `mvp-amendment.md`)
with notes in §7 (allergy status, pregnancy flag, hub), §9 rule 16 (visit sections), §13 (template type), §16 (report
kind, category), §19, §20, §21, §22 and §25 (L-classes, module P31). §23 keeps *Pharmacy* integration out of scope.
**phases.md**: new items under *Clinic feedback 2026-10-28* — "Prescriptions 1a — core", "Prescriptions 1b — prescribing
speed"; "Pharmacy sending (phase 2)" added unticked.

## Owner decisions (2026-10-28)

| # | Decision |
|---|---|
| D1 | Draft and issue in a visit that is In-progress, or Completed **on the same local day** by its provider; reopened visits (§9 rule 25) count as In-progress |
| D2 | The prescriber is the signed-in **provider with a licence number** (`users.license_number`); issue refused without it (drafts allowed) |
| D3 | Receptionist `prescriptions:print`: **issued** prescriptions of **today's** visits in her branches only (print / send) |
| D4 | Assistant: read + print (no drafts in phase 1) |
| D5 | Warnings, never a block on a match: *high* ones need one click **Issue anyway** (optional reason, recorded) |
| D6 | Bilingual **A5** print (A4 as a clinic setting): Latin generic names, directions in the patient's language |
| D7 | Send to the patient as **text** through the clinic's channels (no PDF link — phase 2) |
| D8 | Module `core.prescriptions` (records, core) on **every plan** |
| D9 | Controlled drugs excluded (catalogue flag, not issuable, hint to the national platform) |
| D11 | **Several** prescriptions per visit (e.g. one cash, one insurance) |
| — | A named clinician reviews the seeded drug list, sets and safety table before release — owner item in `docs/todo-later.md`, not a build blocker; the global flag `core.prescriptions` lets the platform switch the module off until then |

## Clarifications (auto-decided, owner may override)

- Read scope: Prescriptions Read is **not** narrowed to own records — the only lists are per patient and per visit, and
  the patient file is clinic-wide (§7 rule 8 v1.29 continuity, §6 rule 35 v1.45). The visit list follows the visit's read.
- The receptionist's print grant arrives with **1b** (its entry point, the Today chip, is 1b) so 1a ships no unreachable grant.
- Child mode: patient under **12 years** at the visit date; weight from the latest intake (020) within **30 days**.
- Unacknowledged *caution* warnings never need a click; only *high* ones do.

## User Scenarios & Testing

### Phase 1a — prescriptions core

**US1 — Prescribe in the visit and print (P1).** In an open visit the doctor opens **Prescription** (beside *Diagnosis*),
picks drugs from the clinic's list (the 10 most used on focus), adjusts dose, frequency and days, and clicks **Issue and
print**: the prescription gets its number and an A5 bilingual PDF opens.
*Independent test*: one drug from the most-used list → printed in 3 clicks; the panel shows a tick and count 1.
1. **Given** an in-progress visit with a confirmed diagnosis, **When** the doctor picks *Amoxicillin 500 mg capsule*,
   **Then** the row fills from the catalogue (500 mg, three times a day, 5 days, 15 capsules, directions EN/AR) and the
   diagnosis is ticked; *Issue and print* numbers it `RX-2026-00001` and opens the PDF.
2. **Given** an issued prescription, **When** the doctor adds a second one in the same visit, **Then** it is a separate
   prescription with its own number at issue (D11).
3. **Given** a diagnosis row, **When** the doctor clicks *Prescribe*, **Then** the panel opens with that diagnosis linked.
4. **Given** a visit completed today, **When** its provider opens the panel, **Then** prescribing works; the next day the
   panel is read-only and the API answers 409 `prescription.visit_closed`.
5. **Given** a provider without a licence number, **When** they issue, **Then** 403 `prescription.license_required`; the
   panel says where to add it (Admin → Users → staff details, added by this feature).
6. **Given** an issued prescription, **When** it is printed in Arabic, **Then** the page is right-to-left, headings are
   bilingual, drug names stay Latin generics, directions are Arabic; *Save to documents* files it in category
   `prescription`; the print carries the letterhead, patient, ICD-10 diagnoses, allergies line, prescriber name /
   specialty / licence, signature and stamp boxes and a QR with "RX-… · code".

**US2 — Safety warnings with an accountable override (P1).**
*Independent test*: a penicillin-allergic patient + amoxicillin → high warning → *Issue anyway* → issued, override in audit.
1. **Given** allergies "Penicillin / البنسلين", **When** amoxicillin is added, **Then** a *high* warning names the class;
   *Issue and print* turns into *Issue anyway* (optional reason ≤ 300); the shown warnings and the reason are stored.
2. **Given** a high warning, **When** a client issues without acknowledging it, **Then** 409
   `prescription.warnings_unacknowledged` with the current warnings.
3. **Given** warfarin in current medications, **When** ibuprofen or metronidazole is added, **Then** *high*; ibuprofen with
   asthma → *caution* (no click); two NSAIDs (here or in a course still running) → *high* duplicate class.
4. **Given** an adult daily total above the catalogue maximum, **Then** *high*; under the entry's minimum age → *high*.
5. **Given** a controlled catalogue entry, a deactivated entry, no items, or an inactive / deceased patient, **Then** the
   action is refused (D9, RX10) — never offered in the picker.

**US3 — Correct or cancel an issued prescription (P1).**
1. **Given** an issued prescription, **When** anything is edited, **Then** 409 `prescription.not_draft`.
2. **Given** an issued one, **When** it is cancelled with a reason (3–300), **Then** it is *Cancelled*, its number is never
   reused and a reprint carries a CANCELLED watermark.
3. **Given** an issued one in a visit still inside D1, **When** *Correct* is chosen, **Then** it is cancelled and a draft
   copy linked to it (`supersedes_id`) opens in one step.
4. **Given** a visit with a draft and an issued prescription, **When** the visit is cancelled, **Then** the draft is removed
   and the issued one stays, marked "visit cancelled".

**US4 — The clinic's drug list (P2).**
1. **Given** a dental clinic, **Then** ~30 seeded generic entries exist (antibiotics, analgesics, mouth preparations; none
   controlled); Owner / Admin at **/admin/drugs** search, add, edit defaults and limits, deactivate — never delete; seeded
   rows keep generic name, form, strength and route.
2. **Given** an entry edited or deactivated, **Then** issued items are unchanged (snapshots) and drafts warn on issue.
3. **Given** Admin → Users, **Then** a provider's licence number and specialty can be entered; Admin → Organization holds
   the clinic licence printed on the letterhead (today neither is editable in the clinic app).

### Phase 1b — prescribing speed

**US5 — Favourite sets (P1).** Set chips above the drug picker — sets matching the visit's diagnosis codes first, then
personal, then clinic-wide. A chip fills a new draft (panel → chip → *Issue and print* = 3 clicks). *Save as my set* keeps a
draft as a personal set; **/admin/prescription-sets** keeps clinic-wide ones (six seeded, clinician review pending).
1. **Given** a visit with diagnosis K04.7 (abscess), **Then** the abscess sets show first.
2. **Given** a set with a deactivated or controlled entry, **When** applied, **Then** that line is skipped with a note.

**US6 — Child dosing from the intake weight (P1).**
1. **Given** a 6-year-old with an intake weight of 20 kg today and amoxicillin suspension 250 mg/5 mL, **Then** the dose is
   computed in mg/kg, shown in mL rounded to 0.5 and capped at the adult single dose; weight and date print.
2. **Given** no weight, or one older than 30 days, **Then** *caution* with *Record weight* (opens the intake).
3. **Given** a mg/kg dose outside the entry's range, **Then** *high*.

**US7 — Repeat, hub card and on-course chip (P2).**
1. **Given** the patient hub, **Then** *Overview* shows *Recent prescriptions* (last three) with *Print*, and *Repeat* when the
   reader has an open visit with this patient; *Repeat* makes a draft there with the items copied and checks re-run.
2. **Given** an issued course still running, **Then** the hub header and the visit strip show "On course: Amoxicillin until
   3 Nov"; nothing is written into `current_medications`.

**US8 — Hand-over: print and send (P1).**
1. **Given** a completed visit today with an issued prescription, **Then** the receptionist's Today card, waiting table row
   and appointment dialog show **Prescription ready** with *Print* and *Send* (2 clicks).
2. **Given** a draft, another day's or another branch's prescription, **Then** the receptionist gets 404.
3. **Given** *Send to patient* (Prescriptions Print + Messages Send), **Then** a text with the number, the drug lines (one
   line joined by " ؛ "), the code and the doctor's name goes through the clinic's channel; consent, contact and limits as
   §13; a message row and audit entry are written. The assistant prints but cannot send.

**US9 — Allergy status and pregnancy flag (P2).**
1. **Given** the patient form, **Then** *No known allergies* is a choice; patients with allergies become *listed*, others
   *unknown*; the panel and print say "None known" / "Not recorded" / the list; *unknown* → *caution*.
2. **Given** a female patient marked *Pregnant* (date, optional due date) or *Breastfeeding*, **Then** the checks use it; a
   pregnancy flag older than 42 weeks is ignored with an *info* "confirm".

### Edge cases (each tested; §21 *Prescriptions*)

Two tabs issue at once (compare-and-set, one number); a linked diagnosis removed (dropped from a draft, the snapshot stays
on an issued one); coverage expired on the insurance route (*caution*, cash suggested); an Admin reopens the visit (D1
applies again); a support session (writes and sends refused); module off (reads answer, writes 403); member outside the
visit's branch (404, 047); catalogue maximum missing (no dose check, *info*); free-text drug (no class checks, *info*).

## Requirements

### Functional — 1a

- **FR-001** Module `core.prescriptions` (records, core) owns `prescriptions` (read / write / print) and `drug_catalog`
  (write); every plan carries it (data step); global flag row enabled.
- **FR-002** Tables `drug_catalog_items`, `prescriptions`, `prescription_items`, `prescription_diagnoses` under forced RLS,
  tenant-tables **DELETE**; `organizations.prescription_paper_size` (a5 / a4, default a5).
- **FR-003** Drafts: create in a visit (D1, 047 branch), edit with `expected_updated_at`, discard (soft); 1–10 items.
- **FR-004** Items from the catalogue (active, not controlled) or free text; name, form, strength, route snapshotted.
- **FR-005** Diagnosis links: diagnosis-kind findings of the same visit; confirmed primary ones pre-ticked; code and names
  snapshotted.
- **FR-006** Issue: provider + licence (D2), visit window (D1), patient active, high warnings acknowledged; compare-and-set
  draft → issued; number `RX-YYYY-NNNNN` taken after the CAS in the same transaction; 8-character verification code;
  snapshots of age, weight, allergies, coverage, prescriber.
- **FR-007** Cancel (reason 3–300) and *Correct* (cancel + linked draft); drafts removed when the visit is cancelled.
- **FR-008** `shared/prescription-safety.ts` + client mirror + parity fixture: allergy class, condition, medication,
  duplicate class (this prescription and running courses), adult maximum, minimum age, controlled; severities info /
  caution / high; every draft answer carries `warnings`.
- **FR-009** `shared/dose.ts` + mirror + fixture: `quantityFor`, `timesPerDay`, course end date.
- **FR-010** Drug catalogue: list / most-used / create / update / activate / deactivate; dentistry seed (~30) through
  `registerSpecialtySeeder` for the dentistry family; seeded identity fields locked.
- **FR-011** Visit panel `prescription` after `diagnosis` (051) with tick + count; *Prescribe* on diagnosis rows;
  `VisitSummaryCard` line; *Print prescription* in Next steps; issued items in `VisitReport`.
- **FR-012** `PrescriptionReport` (A5/A4, bilingual, RTL, QR, watermark); report kind `prescription` (Prescriptions
  Print); `ReportMenu` category prop → documents category `prescription`.
- **FR-013** Timeline type `prescription`; audit entries for every write and the sensitive read; support-session deny.
- **FR-014** Admin → Users licence + specialty; Admin → Organization licence; `/admin/drugs`; help topics.

### Functional — 1b

- **FR-015** `prescription_sets` (personal / clinic-wide, ≤ 10 items, diagnosis codes, seed_key, soft delete); create a
  draft from a set; seeded clinic-wide sets.
- **FR-016** Child dosing: mg/kg columns used, `doseFromWeight`, weight snapshot; paediatric checks in the safety table.
- **FR-017** Repeat (create option `repeat_of`); summary key `prescriptions` (recent three, running courses); hub
  *Recent prescriptions* card; on-course chip in `PatientHubHeader` and `PatientStrip`.
- **FR-018** Receptionist print grant (data step); Today card field `prescriptions_ready`; chips on TodayCard,
  WaitingTable, AppointmentDialog.
- **FR-019** Send: template type `prescription` (own migration for the enum value), placeholders `prescription_number`,
  `prescription_lines`, `verify_code` (+ `doctor_name`), seeded templates, related type `prescription`.
- **FR-020** `patients.allergy_status` (backfill), `pregnancy_status` / `_on` / `pregnancy_due_on`; patient form; checks.

### Key entities

DrugCatalogItem, Prescription, PrescriptionItem, PrescriptionDiagnosis (1a); PrescriptionSet, Patient allergy and pregnancy
fields (1b) — `data-model.md`.

## Success Criteria

- **SC-001** From an open visit, a set or one most-used drug is printed in **3 clicks** (+1 for a high warning).
- **SC-002** Safety and dose functions: server and client agree on every fixture case (parity tests green).
- **SC-003** Two-organisation tests: no route reads or writes another clinic's prescription, drug or set (404).
- **SC-004** Every issue, override, cancel, print, save and send is in the audit log with who and when.
- **SC-005** A prescription with 6 items fits one A5 page in both languages.
- **SC-006** The receptionist hands over today's prescription from the Today board in **2 clicks**.
- **SC-007** `GET /encounters/:id/prescriptions` < 150 ms p95 with 10 prescriptions; the visit chunk stays inside the
  client bundle budget (prescription screens and the PDF lazy).

## Assumptions

- 048–052 take MVP v1.46–v1.50 and merge first; **051** gives the visit a `diagnosis` section (else the panel goes after
  `findings`). The new section is **§28** unless 048–052 took that number (then the next free one).
- Users' `license_number` / `specialty` and the organisation's `license_number` already exist in the schema and API
  (`user.validator.ts:37,56`, `organization.validator.ts:15`) but no clinic screen edits them — 1a adds the fields.
- The drug list, sets and rule table ship as **drafts for clinical review**; numbers in the fixtures are placeholders the
  reviewer confirms. No licensed interaction database (H7); no FHIR MedicationRequest, PDF link, pharmacy partner,
  verification page, stewardship report or dispensing (phase 2).
