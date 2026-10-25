# C4 — Clinical safety, integrity and privacy (static audit)

Repository: `D:\Programing\Projects\clinic_system`, HEAD `75bdd10`, branch `042-production-readiness-audit`, 2026-10-25.
Method: read-only code and test review. Nothing was executed (no jest/vitest/build). Every PASS below is **static**: the
code path was read and a test file was found, but the test was not run. All paths are relative to the repository root
unless absolute.

Severity: P0 blocker, P1 high, P2 medium, P3 low. Class: CONFIRMED BUG, MISSING VERIFICATION, DOC MISMATCH, CLINICAL
GOVERNANCE QUESTION, COMPLIANCE QUESTION, ENHANCEMENT.

No P0 was found. Two P1 items: imported medical notes that never show anywhere (C4-01), and tooth numbers shown in the wrong
notation on treatment-plan and visit screens (C4-02).

---

## (a) Workflow-by-workflow assessment

| # | Workflow | Spec rule | Code (file:line) | Tests | Risk examined | Status |
|---|---|---|---|---|---|---|
| 1 | Patient registration, duplicate warning | §7 r3, §21 Patient 1 | `server/src/modules/patient/patient.service.ts:111-119,148-164`; `patient.repository.ts:141-152` (phone + exact first/last name; no national id, no Arabic name) | `server/tests/patients/phone.test.ts`, `timeline-duplicates.test.ts` | wrong patient / split record | PASS to spec; gap C4-10 |
| 2 | Minor needs emergency contact | §21 Patient 5 | `patient.service.ts:131-144` | `tests/patients/rules.test.ts` | — | PASS (static) |
| 3 | Patient edit | §7 | `patient.service.ts:182-200` (no version check); client `client/src/components/patients/form-values.ts` `changedFields` (sends only changed fields) | patients tests | concurrent edits of alert lists | PASS, residual C4-27 |
| 4 | Patient soft delete | §7 r4, §21 Patient 4 | `patient.service.ts:203-209` → `patient.repository.ts:28` (`status: 'inactive'`, linked records kept) | patients tests | records stay | PASS |
| 5 | Clinical alerts on clinical screens | §21 Patient 3 | `client/src/components/patients/PatientStrip.tsx` (Encounter, Perio pages, TreatmentPlan), `hub/PatientHubHeader.tsx:182-185`, `AppointmentDialog`, `TodayCard`, `WaitingTable`, `IntakeDialog`; server `encounter.service.ts:40-57`, `appointment.repository.ts:10-16` | `client/src/test/components/patients/PatientStrip.test.tsx` | missing alert | PARTIAL — C4-01 (medical notes never shown), C4-17 (truncation, no "no known allergies") |
| 6 | Patient import preview / apply / undo | §7 r15-19 | `patient-import.service.ts:105-119` (A3-2), `:306-327` (A3-1), `patient-import.repository.ts:85-109` (AUD-15), `:202-231` (touches) | `tests/patient-imports/{preview-large,apply-stop,undo,apply}.test.ts` | duplicate creation, false audit, failed undo | A3-1/A3-2/AUD-15 PASS (static); new gap C4-13 (derm); C4-01 (medical notes) |
| 7 | Booking conflicts, provider-day lock | §8 r1-3, §21 Appt 1/8 | `appointment.repository.ts:116-128` (advisory lock), `:168-184` (AUD-13 `updateLocked`), `appointment.availability.ts:51,84` (A2-1), `appointment.service.ts:177-182` (A2-2 duration) | `tests/appointments/{move-race,slots-booking,provider-days-off,reschedule}.test.ts` | double booking | PASS (static) |
| 8 | Status transitions, optimistic locking | §8 table, §21 Appt 8 | `appointment.constants.ts:17-26`; `appointment.repository.ts:194-200` (status compare-and-set; no-show count in same tx); `appointment.service.ts:583-588` | `tests/appointments/{transitions,transition-race}.test.ts` | double click, race | PASS (static) |
| 9 | Check-in / no-show on another day (W-05) | §8 has no date rule | `appointment.service.ts:680-713` (no date check); client `AppointmentDialog.tsx:211,241` | none for the date | wrong visit, wrong no-show flag | FAIL (owner decision open) — C4-03 |
| 10 | Walk-in check-in at any hour | §8 r23 | `appointment.service.ts:907-960` (no clock rules, overlap = warning, patient must be active via `loadContext` `:134-162`) | `tests/appointments/walk-in-checkin.test.ts` | — | PASS (static) |
| 11 | Awaiting payment, let in unpaid | §8 r22 | `appointment.service.ts:689-693,737-743,751-775`; gate only for today's date `invoice.service.ts:485-486` | `tests/appointments/admit-unpaid.test.ts`, `client/src/test/**/AppointmentDialog.awaiting.test.tsx` | — | PASS (static); W-05 lets a future-dated check-in skip the gate (C4-03) |
| 12 | Daily branch ticket | §8 r24 | trigger `server/prisma/migrations/20261024120000_waiting_room_table/migration.sql:26-40` (upsert row lock, keyed on `NEW.date`), unique index same file | `tests/waiting-room/tickets.test.ts` (incl. 20 simultaneous arrivals) | concurrency, day boundary | PASS (static); edge case C4-12 |
| 13 | Call patient, hall screen without patient data | §8 r26 | `appointment.service.ts:722-728`; `appointment.repository.ts:330-336` (no patient field selected); `appointment.calls.ts:21-39`; `client/src/pages/WaitingDisplay.tsx:37-55,96-120` | `tests/waiting-room/{calls-feed,board-and-call}.test.ts`, `client/src/test/pages/WaitingDisplay.test.tsx` | name leak on the TV | PASS for the feed and the screen; account exposure C4-05; device date C4-26 |
| 14 | Encounter state machine, reopen | §9 r9, §18, §21 Enc 2 | `encounter.constants.ts` `ENCOUNTER_TRANSITIONS`; `encounter.service.ts:365-388` (complete), `:413-423` (reopen needs scope `all`); unique live encounter per appointment `migrations/20260923090000_encounters/migration.sql:77` | `tests/encounters/workflow.test.ts`, `create.test.ts` | edits after completion | PASS, except C4-14 |
| 15 | Visit notes save | §9 r10, §21 Appt 8 | `encounter.service.ts:297-320` → `encounter.repository.ts:158-159` (no version); client `client/src/pages/Encounter.tsx:382-401` (sends all three note fields, no `updated_at`) | none for concurrent edits | lost update | FAIL — C4-04 |
| 16 | Findings (kinds, certainty, catalogue snapshot, chronic) | §9 r11-15 | `encounter.service.ts:467-532` (snapshot `:478-485`, chronic append under `FOR UPDATE` `encounter.repository.ts:200-214`) | `tests/encounters/{findings,chronic,assistant-findings,diagnoses,laterality}.test.ts` | wrong finding | PASS (static); authorship C4-18 |
| 17 | Catalogue search Enter (A13-01) | — | `packages/ui/src/Combobox.tsx:50-96,140-141` | `packages/ui/test/Combobox.test.tsx` | wrong finding | PASS (static) |
| 18 | Procedures, multi-tooth, plan link | §9 r6-7, §11 | `encounter.service.ts:680-855`; plan link `treatment-plan.service.ts:1048-1087` (other-patient refused `:1077-1079`; no tooth match); client partial save `ProcedureDialog.tsx:332-344` | `tests/encounters/procedures.test.ts`, `client/src/test/components/encounters/ProcedureDialog.teeth.test.tsx` | wrong tooth, partial save | partly PASS; C4-02, C4-24 |
| 19 | Tooth notation conversion | §10 numbering | `client/src/components/dental/teeth.ts:144-205` (`toothLabel`, `parseToothLabel`) | `client/src/test/components/dental/labels.test.ts` (52 × 3 round-trip), `server/tests/dental/teeth*.test.ts` | wrong tooth | conversion PASS; display FAIL — C4-02, C4-08 |
| 20 | Dental chart writes | §10 | `dental.service.ts` (service audits status / bulk / procedure-driven changes: lines 56, 416, 462, 662, 714, 735) | `tests/dental/*.test.ts` | — | PASS (static); no version check (folded into C4-04) |
| 21 | Treatment plans: accept / amend / complete / revert | §11, §21 TP | `treatment-plan.repository.ts:299-315` (`FOR UPDATE`), `treatment-plan.service.ts:405-436` (status checked before the lock) | `tests/treatment-plans/*.test.ts` | race | PASS (static); C4-25 |
| 22 | Perio entry, last write wins with "overwritten" | §10 P5 | `perio.service.ts:371,473-482`; client `PerioEntryGrid.tsx:206,317,1069-1071` | `tests/perio/teeth.test.ts` | overwrite | PASS to spec (clinician question D-list) |
| 23 | Perio assessment: suggestion, then clinician confirms | §10 P19-P20 | `shared/perio-assessment.ts:133-239`; stored as `suggested`, confirmed columns set only on confirm `perio.service.ts:828-867`; hub shows confirmed columns `perio.summary.ts` | `tests/perio-depth/{assessment-rules,assessment-api}.test.ts`, fixture `tests/fixtures/perio-assessment-reference.json` | auto-diagnosis | Suggestion never stored as a diagnosis: PASS. A5-01 only partly fixed — C4-06 |
| 24 | Perio research analytics | §10 P21+ | client label "Research analytics" (`client/public/locales/en/translation.json:2919`), route behind `perio_chart:analyze` | `tests/research/*` | shown as clinical | PASS (labelled as research) |
| 25 | Derm lesions, numbering, DM5 flag | §27 DM4-DM5 | `derm.service.ts:212-213,251-264,323-360`; flag wording "Warning signs (ABCDE)" (`translation.json:5516`) | `tests/derm/{lesions,observations}.test.ts` | flag shown as diagnosis | PASS (flag only, never a diagnosis) |
| 26 | Derm photo consent (server side) | DM6 | `derm.service.ts:365-383,385-419` | `tests/derm/*`, `client/src/test/components/derm/dialogs.test.tsx` | photo without consent | PASS server-side; C4-15 |
| 27 | Biopsy loop and overdue alert | DM7 | compare-and-set `derm.repository.ts:155`, `derm.service.ts:511-584`; follow-up/alert `derm.follow-up.ts`; turnaround `derm.constants.ts:95` | `tests/derm/biopsies.test.ts` | result not acted on | PASS to spec; clinician gap C4-11 |
| 28 | Derm module turned off | DM1 | hub tab gated by read only `client/src/components/patients/hub/hubTabs.ts:20`; visit step needs the module `client/src/pages/Encounter.tsx:122` | `tests/entitlements/*` | hidden records | records stay readable (safe); DOC MISMATCH C4-28 |
| 29 | Text suggestions inserted into notes | §3 S1-S10 | `client/src/components/text-suggestions/insertText.ts`, `SuggestedTextarea.tsx` (only on a click, into the field whose button was clicked, no patient placeholders) | `client/src/test/components/text-suggestions/{insertText,SuggestedTextarea}.test.ts(x)`, `server/tests/text-suggestions/*` | wrong field / patient | PASS (static) |
| 30 | Consent checked again at sending | §13, §21 Comm 7 | `message/message.queue.ts:167-177` (marketing consent, channel opt-out, inactive patient) | communication / segmentation tests | message after withdrawal | PASS (static) |
| 31 | Clinical export (FHIR / CSV / QR), anonymisation | §10 X-rules, §21 Exchange | `clinical-exchange/anonymise.ts:9-36,46-66`, `fhir.ts:183-203`, `clinical-exchange.service.ts:98-121,139-198,200-243` | `tests/exchange/{anonymise,fhir,export-permissions,import}.test.ts` | re-identification, wrong tooth | PASS for identifiers; C4-08, C4-20 |
| 32 | Cohort export (F-004) | §10 X2 | `clinical-exchange.service.ts:245-250` (token, birth year, gender only) | `tests/exchange/*` | — | FAIL to spec (known) — C4-22 |
| 33 | Microbiology edit/delete (F-005) | §10 P23 | API `microbiology/microbiology.routes.ts:21-22`; UI create only `client/src/components/perio/MicrobiologyDialog.tsx:41` | `tests/perio-depth/microbiology.test.ts` | cannot fix a wrong sample | FAIL to spec (known) — C4-23 |
| 34 | Audit coverage of 038-041 writes | §17 | `audit/audit.registry.ts:90` (appointments: call / admit-unpaid are generic updates), `:141-143` (derm), `:148` (text suggestions), `:78` (summary/skin reads), `:128` (document download) | `tests/audit/{registry,middleware,endpoints}.test.ts`, `tests/waiting-room/board-and-call.test.ts:55-66` | unaudited clinical write | PASS (static) |
| 35 | Audit log cannot be changed | §17 r1 | trigger `migrations/20260921150000_audit_logs/migration.sql:43-51` | `tests/audit/immutability.test.ts` | — | PASS; retention issue C4-07 |
| 36 | Whole-clinic deletion | §25 L5-L10 | `shared/tenant-tables.ts:13-33` (AuditLog kept), `tenant-deletion.service.ts:206-212` | `tests/tenant-deletion/*`, `tests/architecture/tenant-tables.test.ts` | personal data left behind | C4-07 |
| 37 | Data-subject requests (PDPL) | §25 L11 | `data-request/data-request.service.ts` header ("Recording a request erases nothing") | `tests/data-requests/*` | access request cannot be fulfilled | COMPLIANCE — C4-21 |
| 38 | Log redaction | §3 O3 | `shared/redact.ts:16-27`; no request bodies logged (`middleware/access-log.middleware.ts`, `error.middleware.ts`) | `tests/observability/*`, `tests/architecture/logging.test.ts` | clinical text in logs | PASS; small key gaps C4-19 |
| 39 | Client write retries | §3 R28 | `client/src/api/client.ts:240-246,360-376` (reads retried, writes never) | client api tests | duplicate clinical rows | PASS |

---

## (b) Findings

### C4-01 — Imported "Medical Notes" are stored but never shown anywhere in the app
- **Severity / class:** P1 · CONFIRMED BUG (missing alert)
- **Impact:** medical history moved from the old system with the import (for example "pacemaker; on warfarin; bleeding disorder") becomes invisible to clinicians.
- **Failure scenario:** the clinic imports its old patient file with the template's *Medical Notes* column. Values are written to `patients.medical_notes`. No screen shows that field: not the hub, the visit strip, the appointment dialog or the edit form. The doctor treats the patient without seeing it. The separate allergy, chronic-condition and medication lists do show.
- **Evidence:**
  - Import column: `server/src/modules/patient-import/patient-import.constants.ts:47`.
  - Stored: `patient-import.queue.ts:52-56` (`STRING_FIELDS` includes `medical_notes`).
  - API accepts it: `patient.constants.ts:32`, `patient.validator.ts:50`.
  - Client: the only references are the type declarations `client/src/api/patients.ts:59,114`. `PatientFormValues` has no such field, and the hub/strip alerts use only allergies, chronic conditions and medications (`PatientHubHeader.tsx:182-185`, `PatientStrip.tsx`).
- **Endpoints:** `POST /api/v1/patient-imports` → apply; `POST/PUT /api/v1/patients`.
- **Requirement:** §21 Patient 3 ("prominent alert on all clinical screens"); §7 Patient `medical_notes`.
- **Existing test:** none checks that the field is displayed.
- **Confidence:** high.
- **Minimal fix:** show `medical_notes` on the hub Overview and as an alert-style line in `PatientStrip` / hub header, and make it editable on the patient form. Until then, refuse or remap the import column.
- **Regression test:** client test that an imported patient with `medical_notes` shows it in the hub and on the visit strip. Import test asserting the value round-trips.
- **Owner:** engineering + clinician (where it is shown).
- **Blocks production:** yes, for any clinic migrating data with the import. Otherwise pilot-only.

### C4-02 — Tooth numbers shown in raw stored (Universal) form next to notation-aware labels
- **Severity / class:** P1 · CONFIRMED BUG (wrong-tooth display risk)
- **Impact:** users set to FDI (the usual notation in the pilot region; the default is Universal) see Universal numbers in several places, sometimes next to FDI labels on the same card.
  - Example: "Extraction · #18" on the plan table means Universal 18, which is FDI 37 (lower left second molar). FDI 18 is the upper right third molar.
  - Deciduous teeth show as "#54" even in Universal mode, where they should be letters (A–T).
- **Failure scenario:** a dentist in FDI mode reads the treatment-plan table or the visit summary to choose the tooth to treat, and misreads the number. The chart and the tooth field use the correct notation, so the error can be caught there, but only if someone cross-checks.
- **Evidence (raw `tooth_number` rendered):**
  - `client/src/pages/TreatmentPlan.tsx:437`
  - `client/src/components/treatment-plans/EncounterPlansCard.tsx:71`
  - `client/src/components/encounters/VisitSummaryCard.tsx:143` (procedures). The same card uses `toothLabel(tooth, labelMode)` for chart changes at `:68`.
  - `client/src/components/encounters/ProcedureDialog.tsx:154,160` (planned-item options). The same dialog is notation-aware at `:259,292`.
  - `client/src/pages/PerioExam.tsx:61`
  - Default notation: `client/src/preferences/store.ts:106` (`'universal'`).
- **Requirement:** §10 numbering and display modes ("display only — stored numbers never change", `teeth.ts:124`).
- **Existing test:** `labels.test.ts` covers conversion only. No test checks that these screens honour the notation.
- **Confidence:** high.
- **Minimal fix:** render every tooth through `toothLabelOf(n, labelMode)` (`client/src/components/dental/teeth.ts:153`).
- **Regression test:** render TreatmentPlan, VisitSummaryCard, EncounterPlansCard and ProcedureDialog in FDI mode and assert "26" (not "#14") for stored 14, and "B" in Universal mode for stored 54.
- **Owner:** engineering; clinician to agree a notation policy (D-list).
- **Blocks production:** yes (small fix).

### C4-03 — W-05: check-in and no-show accepted on any day; side effects
- **Severity / class:** P2 · CONFIRMED BUG pending an owner decision (open in `docs/todo-later.md:56-58`)
- **Impact (all from one mistaken check-in of a future appointment):**
  - The patient's visit is linked to the wrong appointment. The visit page reads the intake through the appointment, so vitals recorded on today's appointment are missing in the visit.
  - The ticket comes from the future day's counter.
  - The payment-before-waiting-room gate is skipped: the gate applies only when the appointment is dated today (`invoice.service.ts:485-486`).
  - A mistaken no-show permanently raises `no_show_count`. Re-booking never lowers it (C4-16), and three trigger the front-desk flag.
- **Failure scenario:** a patient booked today and tomorrow. Reception opens tomorrow's appointment from the calendar and clicks *Check in*. The doctor starts the visit from it.
- **Evidence:**
  - `server/src/modules/appointment/appointment.service.ts:680-713`: no date or time check.
  - Client offers both actions on any date: `client/src/components/appointments/AppointmentDialog.tsx:211` (Check in), `:241` (No-show). The dashboard board is read-only on other days (`client/src/components/dashboard/WaitingList.tsx:217-223`), but the dialog is not.
- **Endpoints:** `POST /appointments/:id/check-in`, `/no-show`.
- **Requirement:** none yet. The audit's recommended rule is check-in only on the appointment's day, no-show only after its start time.
- **Existing test:** none. `tests/appointments/transitions.test.ts:17-26` checks in appointments on later days, so a fix must update those tests.
- **Confidence:** high.
- **Minimal fix:** in `transition()`, refuse `checked_in` / `awaiting_payment` unless `isoDate(date) === nowInZone(tz).date`, and refuse `no_show` before the start time (409 with a key). Hide the buttons in the dialog on other days.
- **Regression test:** check-in of tomorrow's appointment → 409. No-show before the start time → 409. No-show after → 200.
- **Owner:** owner (spec rule) → engineering.
- **Blocks production:** pilot-only (decide before go-live).

### C4-04 — Clinical records have no version check: silent lost updates
- **Severity / class:** P2 · CONFIRMED BUG (concurrency)
- **Impact:** visit notes, findings, procedures, tooth records and conditions, plans and intake are written last-write-wins with no stale detection. Only appointments have a version check (§21 Appt 8). Perio teeth and derm lesions overwrite but report it.
- **Failure scenario:** the doctor has the visit open in two tabs or on two devices.
  - B saves new clinical notes.
  - A later changes only the chief complaint and saves (or *Complete visit* flushes pending notes).
  - A sends all three note fields, so B's notes are overwritten without warning. The old text survives only in the audit diff.
- **Evidence:**
  - Client sends all fields and no `updated_at`: `client/src/pages/Encounter.tsx:382-401`.
  - Server: `encounter.service.ts:297-320` → `encounter.repository.ts:158-159` (`update where {id}`), and `encounter.validator.ts` has no `updated_at`.
  - Same pattern: `updateDiagnosis` (`encounter.service.ts:546-570`), `updateProcedure` (`:766-855`), and `dental.service` tooth/condition updates.
- **Requirement:** §21 Appointment 8 (stated for appointments only), §9 r10.
- **Existing test:** none.
- **Confidence:** high.
- **Minimal fix:** accept an optional `updated_at` on `PUT /encounters/:id` and write with `updateMany({ id, updated_at })` → 409 `errors.stale_update`. Have the client send only the dirty fields plus `updated_at`, and show "changed elsewhere — reload".
- **Regression test:** two PUTs with the same `updated_at` → the second returns 409.
- **Owner:** engineering; clinician to confirm the desired behaviour.
- **Blocks production:** no (pilot acceptable with staff guidance).

### C4-05 — The waiting-hall TV stays signed in with a staff account that can read every patient on the schedule
- **Severity / class:** P2 · COMPLIANCE QUESTION
- **Impact:** the hall screen itself shows no patient data. But the minimum role it needs (Appointments Read) also returns, through the normal appointment endpoints:
  - every scheduled patient's name and phone,
  - their allergies, chronic conditions and medications.
  The session is long-lived (refresh token 7 days, `server/src/config/env.ts:118`; whether rotation extends it was not verified). Anyone who can reach the TV's browser — keyboard, remote, tab switch — can open `/appointments`.
- **Evidence:**
  - Route needs only `appointments:read`: `client/src/App.tsx:146`.
  - The patient select returned to the same permission: `appointment.repository.ts:7-17`.
  - No display-only permission or kiosk token exists (`server/src/config/permissions.ts` has none).
  - `docs/todo-later.md:101-102` leaves the account choice to the owner.
- **Requirement:** §8 r26 ("never patient names" on the screen); §20.
- **Existing test:** `calls-feed.test.ts:37` covers the feed only.
- **Confidence:** high.
- **Minimal fix:** a `waiting_display:read` permission (or a branch display token) that allows only `GET /appointments/calls` and `/waiting-display`, plus a dedicated preset role.
- **Regression test:** a display-only role gets 403 on `GET /appointments` and 200 on `/appointments/calls`.
- **Owner:** owner / legal + engineering.
- **Blocks production:** pilot-only (operating procedure until fixed).

### C4-06 — A5-01 only partly fixed: "Health" is still suggested when bleeding or gingival margins were never recorded
- **Severity / class:** P2 · CONFIRMED BUG (clinical-decision support) + CLINICAL GOVERNANCE QUESTION
- **Impact — two paths still lead to "health":**
  1. **Bleeding not charted:** `perio_sites.bleeding` cannot be empty; it defaults to false (`server/prisma/schema.prisma:1916`). Charting depths without bleeding scores therefore gives BOP 0 %, not "not recorded". The code's "bleeding missing" branch (`perio-assessment.ts:171`) is unreachable once 6 or more teeth are measured: `bop_pct` is null only when no site was measured (`:296`, together with `:142`).
  2. **Gingival margins not charted:** with every depth ≤ 3 mm, attachment loss cannot be computed (`shared/perio.ts:30-31`). The case definition then falls through to "health" (`perio-assessment.ts:163-165`) and nothing is named as missing. A treated periodontitis patient with recession can be suggested "health".
- **Mitigation:** it is only a suggestion. The clinician must confirm it (`perio.service.ts:828-867`), but the card pre-fills the suggested values (`client/src/components/perio/PerioAssessmentCard.tsx:70-77`).
- **Requirement:** §10 P19, §21 Perio depth 5 ("input missing → that value not suggested; the input is named").
- **Existing test:** the fixture case `deep_pockets_without_margins` (commit `259c94d`) covers only depths > 3 mm.
- **Confidence:** high.
- **Minimal fix:** track whether the bleeding layer was assessed (a nullable `bleeding`, or a per-exam "layers recorded" marker — the service already tracks changed layers at `perio.service.ts:466`). Suggest nothing and name `bleeding` / `gingival_margin` when they are absent.
- **Regression test:** add fixture cases "PD ≤ 3, no GM, no BOP" → `diagnosis: null` with `missing` containing `bleeding` and `gingival_margin`.
- **Owner:** clinician sign-off + engineering.
- **Blocks production:** pilot-only.

### C4-07 — Patient data stays in the permanent audit log after a clinic is deleted
- **Severity / class:** P2 · COMPLIANCE QUESTION (legal)
- **Impact:** audit entries keep before/after values. These include names, phones, allergy lists, clinical notes, and the full patient snapshot on an import-undo delete. Audit entries are permanent by design, and the whole-clinic deletion keeps them. So the medical record outlives the clinic's deletion and any erasure request.
- **Evidence:**
  - Values stored: `audit/audit.service.ts:88-108` (`diff`, `removal`); only secrets are excluded (`audit.constants.ts:8`).
  - Kept on deletion: `shared/tenant-tables.ts:17` (`'AuditLog'` in KEEP), `tenant-deletion.service.ts:23`.
  - Unchangeable: `migrations/20260921150000_audit_logs/migration.sql:43-51`.
- **Requirement:** §17 r1 vs §25 L9 / PDPL retention (`TENANT_RETENTION_DAYS` placeholder, `docs/todo-later.md:198-200`).
- **Existing test:** `tests/audit/immutability.test.ts` covers immutability only.
- **Confidence:** high.
- **Minimal fix:** legal decision first. Options: store only field names (not values) for clinical fields; or encrypt `changes` with a per-clinic key that is destroyed at deletion; or a documented retention exception.
- **Regression test:** after a deletion run, no audit entry of the organisation contains patient values (if the decision is to remove them).
- **Owner:** legal / owner.
- **Blocks production:** yes, until legal sign-off (not for the pilot).

### C4-08 — Printed and exported clinical records do not state which tooth notation they use; the visit report has no teeth at all
- **Severity / class:** P2 · CONFIRMED (design gap) / ENHANCEMENT
- **Impact — wrong-tooth risk wherever the record leaves the app (referral, lab, patient):**
  - **Chart report:** the planned-work lines and the chart image use the printing user's notation and say nothing about it (`client/src/components/dental/DentalChartSection.tsx:63-82`).
  - **CSV / XLSX export:** the `tooth` column is the stored mixed scheme (Universal 1–32 plus FDI 51–85) with no label (`clinical-exchange.service.ts:120-136`).
  - **Identified CSV:** carries no patient identity at all (`:186`), so a saved file cannot be tied back to its patient.
  - **Visit report:** lists findings and procedures with no tooth (`client/src/pages/Encounter.tsx:604-613`).
  - FHIR is correct: it uses explicit ADA and ISO 3950 codes.
- **Requirement:** §10 X5 (reports), §16.
- **Existing test:** none for the notation label.
- **Confidence:** high.
- **Minimal fix:**
  - Print "Tooth numbering: FDI / Universal / Palmer" in each report header.
  - Add teeth to the visit report lines.
  - Name the CSV column `tooth_universal` (or add `tooth_fdi`), and add the file number when the export is identified.
- **Owner:** engineering + clinician.
- **Blocks production:** no.

### C4-09 — Front-desk patient picker shows only name and phone
- **Severity / class:** P2 · ENHANCEMENT (wrong-patient)
- **Impact:**
  - Booking, walk-in check-in, waitlist, data requests, invoices and payments choose the patient from rows showing only name and phone. There is no file number, age or ID.
  - Family members who share a phone and a similar name look the same.
  - Older search answers can also overwrite newer ones: there is no request sequence guard, unlike the header search.
- **Evidence:**
  - Picker: `client/src/components/patients/PatientPicker.tsx:37-45,99-107`.
  - Compare the header search: `client/src/layout/HeaderPatientSearch.tsx:35-45,133-141` (age, number, national id, sequence guard).
- **Requirement:** §21 Patient 1 (spirit), §7 r14.
- **Existing test:** `client/src/test/components/patients/PatientPicker.test.tsx` (behaviour only).
- **Confidence:** high.
- **Minimal fix:** show file number, age and national id in the rows, and add the `requestSeq` guard.
- **Owner:** engineering.
- **Blocks production:** no.

### C4-10 — Registration does not warn about duplicates by national ID (the import does)
- **Severity / class:** P2 · ENHANCEMENT
- **Impact:** a second file for the same person, registered under a different name spelling or phone, gets no warning. The medical record splits, and an allergy recorded on one file is missing on the other.
- **Evidence:**
  - Registration matches phone + first/last name only: `patient.service.ts:111-119`, `patient.repository.ts:141-152`.
  - The import also matches national id: `patient-import.repository.ts:141`.
  - No unique index on `national_id`. No patient merge feature exists.
- **Requirement:** §7 r3 (conformant), §21 Patient 1.
- **Confidence:** high.
- **Minimal fix:** add `national_id` and (name_ar + date of birth) arms to `findDuplicates`.
- **Owner:** owner + engineering.
- **Blocks production:** no.

### C4-11 — Biopsy loop: a result that was received but never given to the patient never alerts; any result clears the warning flag
- **Severity / class:** P2 · CLINICAL GOVERNANCE QUESTION (conforms to DM7)
- **Impact:**
  - `biopsy_overdue` fires only for biopsies still awaiting a result (`derm.follow-up.ts`; `repo.overdueBiopsies`). A resulted biopsy whose patient was never told — the classic missed-result failure — stays as a follow-up row with no alert and no "overdue".
  - Any result, malignant included, clears `warning_abcde` (`derm.service.ts:546`). The lesion then appears unflagged on the map unless a doctor sets `clinical_concern`.
  - The turnaround is fixed at 14 days for every clinic (`derm.constants.ts:95`).
- **Requirement:** §27 DM5, DM7 (spec lines 6160-6172).
- **Existing test:** `tests/derm/biopsies.test.ts`.
- **Confidence:** high.
- **Minimal fix (if the clinician agrees):**
  - Alert on `resulted` with no `patient_informed_on` after N days.
  - Keep the flag, or set `clinical_concern`, when the result is a neoplasm code (C43, C44, D03).
- **Owner:** clinician.
- **Blocks production:** no (beta module).

### C4-12 — A ticket moves with an appointment to another day and can block that day's check-ins
- **Severity / class:** P3 · CONFIRMED BUG (API-only path)
- **Mechanism:**
  - A re-booking through `PUT` keeps `ticket_number`. Only the arrival fields are cleared (`appointment.service.ts:650-653`).
  - The same `PUT` may change `date`. Tickets are unique per branch, date and number (migration `20261024120000_waiting_room_table`), and the counter row for the target day knows nothing of the moved number.
  - When that day's counter reaches the moved number, each arrival's update fails with 409 `errors.conflict` (`error.middleware.ts:48-49`). The failed transaction rolls the counter back, so every later check-in at that branch that day fails the same way.
- **Reachability:** the UI re-books in place without a date change (`AppointmentDialog.tsx:259-263`), so this needs a direct API call.
- **Existing test:** none (`tests/waiting-room/tickets.test.ts:91` covers the same date only).
- **Minimal fix:** clear `ticket_number` when the date changes, or refuse a date change on a row that has a ticket.
- **Owner:** engineering.
- **Blocks production:** no.

### C4-13 — Patient-import undo fails when an imported patient has only dermatology records
- **Severity / class:** P3 · CONFIRMED BUG (A3-1 class regression, no data loss)
- **Mechanism:**
  - `findTouches` predates 038 and does not check `derm_lesions` or `derm_photo_consents` (`patient-import.repository.ts:202-231`).
  - Both tables reference patients with ON DELETE RESTRICT (`migrations/20261023120000_dermatology_module/migration.sql:214,280`).
  - `deleteMany` therefore fails with P2003 → 400 `errors.invalid_reference` (`error.middleware.ts:52-53`), and the whole undo fails. The A3-1 ordering still prevents false "deleted" audit entries.
- **Existing test:** `tests/patient-imports/undo.test.ts` has no derm case.
- **Minimal fix:** add both tables to the touch check (`has_derm`). Better: a structural test that every FK to `patients` appears in `findTouches`.
- **Owner:** engineering.
- **Blocks production:** no.

### C4-14 — A procedure's status can be changed on a completed or cancelled visit without reopening it
- **Severity / class:** P3 · DOC MISMATCH / CONFIRMED (API-only)
- **Mechanism:**
  - `updateProcedure` skips `assertEditable` when only `status` is sent (`encounter.service.ts:772-773`).
  - A doctor with own-scope Encounters Update can cancel, or reinstate, a procedure on their completed visit, which triggers the chart and plan hooks.
  - §9 r9 / §21 Encounter 2 say only an Admin may edit a completed visit, after reopening. Spec 009 #9 (`specs/009-encounters/spec.md:57`) expects 409.
- **Reachability:** the UI offers the action only on open visits (`VisitServicesCard.tsx` / `ProcedureDialog.tsx:376-429`); tests reopen first (`tests/billing/refunds-credits.test.ts:224-225`).
- **Minimal fix:** apply `assertEditable` to status changes as well, or allow only `completed→cancelled` on a completed visit with full scope. Add a test.
- **Owner:** engineering + owner.
- **Blocks production:** no.

### C4-15 — Derm photo consent: a recorded refusal can be overridden by a "verbal consent" tick; ordinary documents bypass the consent
- **Severity / class:** P3 · COMPLIANCE QUESTION
- **Impact:**
  - **Refusal overridden:** when the latest consent says clinical record = no, the upload dialog still offers the verbal-consent tick. The server then records a new verbal consent and accepts the photo (`derm.service.ts:365-383`; client `PhotoUploadDialog.tsx:29-30,74-78`). The refusal is labelled "none" rather than "refused" (`PhotoConsent.tsx:89`). The spec wording allows this (DM6).
  - **Consent bypassed:** photos uploaded through the ordinary documents module (category `photo`) are never checked against the dermatology consent, even after a withdrawal.
- **Owner:** legal / clinician.
- **Blocks production:** no.

### C4-16 — A no-show count is never reversed
- **Severity / class:** P3 · CONFIRMED
- **Mechanism:** a no-show raises the count in the same transaction (`appointment.repository.ts:198`). Re-booking (`no_show → scheduled`) does not lower it (`appointment.service.ts:608-653`). A mistaken no-show (C4-03) therefore counts towards the 3-no-show flag forever.
- **Owner:** owner.
- **Blocks production:** no.

### C4-17 — Alert presentation limits
- **Severity / class:** P3 · CLINICAL GOVERNANCE QUESTION
- **Impact:**
  - **Truncation:** on the visit, perio and plan pages the alert chips are cut at 320 px (`PatientStrip.tsx`, the `truncate max-w-[320px]` badge). The full text is only in a hover title, which touch screens cannot reach.
  - **No "none known" state:** allergies, chronic conditions and medications are free-text lists, so an empty list cannot say "no known allergies" as opposed to "not asked".
  - **No checking:** there is no allergy–treatment check (and no prescribing module).

### C4-18 — Who recorded a finding or tooth condition is only in the audit log
- **Severity / class:** P3 · ENHANCEMENT
- **Mechanism:** `Diagnosis` (findings — assistants record symptoms and signs) and `ToothCondition` have no `created_by` / `recorded_by` column. The visit's `provider_id` stands in on screen. Attribution survives only in the permanent audit log (`server/prisma/schema.prisma`, models `Diagnosis`, `ToothCondition`).

### C4-19 — Log-redaction key list misses some clinical free-text keys
- **Severity / class:** P3 · ENHANCEMENT
- **Mechanism:** `SENSITIVE_KEY` (`shared/redact.ts:16-27`) matches `notes` but not the singular `note`, which `derm` uses (`note`, `dermoscopy_note`). It also misses `reason` (`cancel_reason`, `unpaid_admission_reason`) and `description`.
- **Why low:** no request bodies are logged, so these keys would leak only if a future log call passed such a field.

### C4-20 — "Anonymised" exports are pseudonymised
- **Severity / class:** P3 · COMPLIANCE QUESTION
- **Mechanism:**
  - The FHIR and cohort outputs keep gender, birth year and exact service dates (`fhir.ts:196-202`; condition/procedure dates).
  - The anonymiser's identifier list omits `previous_file_number`, `tags` and `occupation` (`anonymise.ts:9-36`). The current outputs do not emit them, but any future output that spreads the anonymised record would.
- **Minimal fix:** state "pseudonymised" in the UI, shift or round dates, and extend the identifier list.

### C4-21 — PDPL access requests have no tool to produce a full patient record
- **Severity / class:** P2 · COMPLIANCE QUESTION
- **Gap:** the register records requests but performs nothing (`data-request.service.ts` header). The only patient-level export (clinical exchange) covers chart and perio. Visits, notes, findings, documents, intake, billing and dermatology are not included.

### C4-22 — F-004 confirmed: the cohort export carries no clinical data
- **Severity / class:** P3 · DOC MISMATCH (known)
- **Evidence:** only token, birth year and gender are exported (`clinical-exchange.service.ts:245-250`), whatever data set is chosen (§10 X2). Owner decision open (`docs/todo-later.md:9-10`).

### C4-23 — F-005 confirmed: microbiology samples cannot be corrected in the UI
- **Severity / class:** P3 · DOC MISMATCH (known)
- **Evidence:** the API has edit and delete (`microbiology.routes.ts:21-22`); the UI only creates (`MicrobiologyDialog.tsx:41`). A sample recorded for the wrong patient or with a wrong value stays in the record unless someone uses the API.

### C4-24 — Linking a procedure to a planned item does not check the tooth
- **Severity / class:** P3 · ENHANCEMENT
- **Mechanism:** `validatePlannedLink` checks patient, plan state and item state (`treatment-plan.service.ts:1072-1086`), but not that the procedure's tooth matches the planned item's. Picking the item pre-fills its tooth (`ProcedureDialog.tsx:179-197`), but the user can change it, and the plan then marks the other tooth done. Combined with C4-02, this raises the wrong-tooth risk.
- **Minimal fix:** warn when the teeth differ.

### C4-25 — Treatment-plan transitions check the status before taking the lock
- **Severity / class:** P3 · CONFIRMED (race)
- **Mechanism:** `loadPlan` + `assertPlanTransition` run outside `withPlanLock` (e.g. `acceptPlan` `treatment-plan.service.ts:405-436`), so concurrent accept and cancel can both pass.
- **Minimal fix:** re-read the status inside the lock.

### C4-26 — The hall screen asks for "today" by the TV's own clock
- **Severity / class:** P3
- **Mechanism:** `WaitingDisplay.tsx:38` sends `localToday()` (the browser's day). Around midnight, or on a TV set to another timezone, it shows nothing. The server default — the clinic's timezone (`appointment.calls.ts:25`) — would be correct if the client omitted `date`.

### C4-27 — Concurrent edits of alert lists: last write wins per field
- **Severity / class:** P3
- **Mechanism:** the edit sends whole list fields (`form-values.ts` `changedFields`) with no version check (`patient.service.ts:182-200`). Two users adding different allergies at the same time lose one. A chronic condition added by a visit can likewise be overwritten by an open edit form.

### C4-28 — DM1 says no dermatology screen when the module is off; the hub tab stays
- **Severity / class:** P3 · DOC MISMATCH (in the safe direction)
- **Mechanism:** the hub *Skin* tab is gated only by `derm_chart:read` (`hubTabs.ts:20`), which survives as read-only access. The visit step does require the module (`Encounter.tsx:122`).
- **Recommendation:** keep the code behaviour (records stay visible) and amend the spec.

---

## (c) Historical adjudication

| Item | Claim | Verdict | Evidence |
|---|---|---|---|
| W-05 | Check-in / no-show accepted days early; owner decision | **Still open — confirmed** (no guard; also skips the payment gate; ticket from the future day) | `appointment.service.ts:680-713`; `AppointmentDialog.tsx:211,241`; `invoice.service.ts:485-486`; `docs/todo-later.md:56-58` |
| F-004 | Cohort export ignores the data set | **Confirmed open** | `clinical-exchange.service.ts:245-250` |
| F-005 | Microbiology not editable or deletable in the UI | **Confirmed open** | `microbiology.routes.ts:21-22` vs `MicrobiologyDialog.tsx:41` |
| A5-01 | No "Health" suggestion when inputs are missing | **Partly fixed**: depths > 3 mm without margins fixed; missing bleeding undetectable (dead branch); depths ≤ 3 mm without margins still "health" | `perio-assessment.ts:160-174,296`; `schema.prisma:1916` → C4-06 |
| A13-01 | Combobox Enter picked a stale result | **Fixed (static)** | `packages/ui/src/Combobox.tsx:50-96,140-141`; `packages/ui/test/Combobox.test.tsx`. Note: `PatientPicker` has a similar stale-answer gap (C4-09) |
| A3-1 | Import undo ignored records; false audit entries | **Fixed (static)** for the 2026-10-19 tables; **regressed for dermatology tables** (C4-13) | `patient-import.service.ts:306-327`; `patient-import.repository.ts:202-231` |
| A3-2 | Preview over 6,500 rows exceeded the bind limit | **Fixed (static)** — batches of 2,000 | `patient-import.service.ts:105-119`; `tests/patient-imports/preview-large.test.ts` |
| AUD-15 | Retried apply re-created a chunk | **Fixed (static)** — progress saved in the chunk's transaction | `patient-import.repository.ts:85-109`; `tests/patient-imports/apply-stop.test.ts` |
| AUD-13 | Move checked conflicts then wrote unlocked | **Fixed (static)** — advisory lock on the target provider-day, conflicts re-checked, `updated_at` compare-and-set | `appointment.repository.ts:168-184`; `tests/appointments/move-race.test.ts` |
| A2-1 | Scheduled provider's day off was bookable | **Fixed (static)** | `appointment.availability.ts:51,84`; `appointment.repository.ts:230-231`; `tests/appointments/provider-days-off.test.ts` |
| A2-2 | No service/length choice when booking | **Fixed (static, server side)** — duration from service, else the slot | `appointment.service.ts:177-182`; client `BookAppointmentDialog.tsx:104-113` (not walked) |
| AUD-20 | Hub scopes inconsistent | **Fixed (static, not deeply re-verified)** — timeline sources carry provider and permission; summary read audited | `patient.service.ts:335-353`; `audit.registry.ts:78`; `tests/hub/continuity.test.ts` |
| 041 hall screen | No names on the hall screen | **Verified statically**: the feed selects no patient field; the screen renders ticket, doctor, room, time | `appointment.repository.ts:330-336`; `appointment.calls.ts:28-38`; `WaitingDisplay.tsx:96-120`; `calls-feed.test.ts:37` |
| 041 tickets | One per branch-day, concurrency-safe | **Verified statically** (upsert row lock; 20 simultaneous arrivals tested); edge case C4-12 | migration `20261024120000_waiting_room_table`; `tickets.test.ts:103` |
| 041 not checked live | Chime sound, *Fee taken by* with two payers | Still owner walk items (`docs/status-report.md:51-52`, `docs/todo-later.md:97-105`). New item: the hall-TV account exposure (C4-05) is not covered by any walk | — |

---

## (d) Items needing a licensed clinician's sign-off (separate from software acceptance)

1. **Dental clinical catalogue:** 202 ICD-10-CM K00–K14 codes plus symptoms, signs and chronic conditions (`clinical-catalog.seed.ts`). Not signed (D18).
2. **Dermatology catalogue:** about 80 entries and 16 starter services (`derm.seed.ts`; `docs/todo-later.md:136-138`).
3. **Chart-derived finding suggestions:** the rule table (`server/src/shared/finding-rules.ts`) and the contradiction warnings / allowed combinations (§10 rules 14-22).
4. **Perio 2018 classification implementation** (`shared/perio-assessment.ts`): the 6-measured-teeth minimum; interdental CAL ≥ 2 mm at ≥ 2 teeth; health/gingivitis BOP thresholds; bone loss estimated from root length (`perio-anatomy.ts`); grade ratios and risk overrides; the Ramseier recall table and step-down.
5. **Perio behaviour when inputs are missing** (C4-06) and whether a suggested assessment should be pre-filled for confirmation.
6. **Perio "overwritten" behaviour:** last write wins with a notice (P5), and the stability / closed-pocket definitions (P22).
7. **DM5 warning flag:** any ABCDE "yes" or ≥ 6 mm; "not assessed" counts as no.
8. **DM7:** the 14-day turnaround; who receives the alert; no escalation for a resulted result not given to the patient; clearing the flag on any result (C4-11).
9. **DM6 consent:** a verbal tick overriding a recorded refusal; withdrawal not affecting photos stored as ordinary documents (C4-15).
10. **Alert display rules:** which lists are alerts; truncation; "no known allergies"; the imported `medical_notes` (C4-01, C4-17).
11. **Chronic conditions:** a chronic-condition finding is appended to the patient's list automatically, and removing the finding does not remove it (§21 Findings 2-3).
12. **Intake ranges and units** (`server/src/shared/intake.ts`) and the BMI display.
13. **Chart type:** adult from age 12 (`ADULT_AGE_THRESHOLD`, `client/src/components/dental/teeth.ts:254`).
14. **Tooth-notation policy:** per user or per clinic, and the label on prints (C4-02, C4-08).
15. **Derm procedure-setting ranges:** laser fluence, wavelength, spot size; cryotherapy cycles and seconds (`derm.constants.ts:113-130`).
16. **Microbiology:** the 12-code panel and count scale (§21 Perio depth 11).
17. **Visit report contents:** teeth, findings certainty, notes (C4-08).
18. **Text-suggestion starter wording:** 100 sentence pairs (`text-suggestion.seed.ts`; `docs/todo-later.md:112-114`).
19. **Multi-tooth entry rules:** owner request `61856e1` (`docs/todo-later.md:20-22`).

---

## (e) Consent and privacy matrix

| Data / flow | Consent or legal basis | Enforced where | At delivery / read time | Gap |
|---|---|---|---|---|
| Derm lesion photographs | DM6 clinical-record consent or verbal tick | Server `derm.service.ts:365-383,403` | Read = audited document download (`audit.registry.ts:128`) | Refusal overridable; ordinary-document photos bypass (C4-15) |
| Other clinical documents and photos | None required (§16) | — | Download audited | No consent capture (governance) |
| Messages (reminders, invoices, follow-ups) | Channel consent (`consent` module) | Send and preview `message.service.ts:345,476` | Worker re-checks `message.queue.ts:167-177` | — |
| Marketing campaigns | Marketing opt-in, STOP replies | Release and send | Worker re-checks marketing consent | (STOP handling in the messaging audit) |
| Hall display | Not personal data | Feed `appointment.repository.ts:330-336` | — | Display account exposes the schedule's patient data (C4-05) |
| Clinical export (identified) | Owner/Admin `clinical_data:export` | `clinical-exchange.service.ts:98-121` | Audited `export` | CSV has no notation or identity (C4-08) |
| Clinical export (anonymised) | Doctor own-scope | Same | Audited | Pseudonymised only (C4-20) |
| Cohort export | Owner/Admin | `exportCohort` | Audited | No clinical content (C4-22) |
| Whole-clinic export | Owner, single-use 5-min token | tenant-export | Audited | — |
| Clinic deletion | Owner confirmation + operator | tenant-deletion | Audited | Patient data stays in the audit log (C4-07) |
| Data-subject requests | PDPL register | data-request | — | No access or erasure tooling (C4-21) |
| Logs | n/a | `shared/redact.ts` | — | Small key gaps (C4-19) |
| Audit trail | §17 | Trigger blocks UPDATE/DELETE | Owner/Admin read | Retention conflict (C4-07) |

---

## (f) Test files the main agent should run

**Server** (`server/`, one jest process per folder):
- `tests/appointments/{transitions,transition-race,move-race,walk-in-checkin,admit-unpaid,provider-days-off,slots-booking,reschedule,waitlist-booking}.test.ts`
- `tests/waiting-room/{tickets,calls-feed,board-and-call,fee-payments}.test.ts`
- `tests/encounters/*.test.ts`
- `tests/patients/*.test.ts`
- `tests/patient-imports/{undo,apply,apply-stop,preview,preview-large,state-machine}.test.ts`
- `tests/perio/{rules,teeth,lifecycle}.test.ts`, `tests/perio-depth/{assessment-rules,assessment-api,microbiology}.test.ts`
- `tests/derm/{lesions,observations,biopsies,settings-seed}.test.ts`
- `tests/exchange/{anonymise,fhir,export-permissions,import}.test.ts`
- `tests/audit/{immutability,registry,middleware,endpoints}.test.ts`
- `tests/hub/*.test.ts`, `tests/intake/*.test.ts`, `tests/text-suggestions/*.test.ts`
- `tests/dental/{teeth,teeth-table,procedures,status-rule}.test.ts`, `tests/treatment-plans/*.test.ts`
- `tests/tenant-deletion/*`, `tests/tenant-export/*`, `tests/data-requests/*`
- `tests/architecture/tenant-tables.test.ts`, `tests/observability/*` (redaction)
- `tests/billing/refunds-credits.test.ts` (procedure cancel after reopen)

**Client** (`client/src/test/`):
- `components/dental/labels.test.ts`
- `components/encounters/{ProcedureDialog.teeth,VisitSummaryCard}.test.tsx`
- `pages/{TreatmentPlan,Encounter,WaitingDisplay}.test.tsx`
- `components/patients/{PatientPicker,PatientStrip}.test.tsx`
- `components/perio/{metrics.test.ts,PerioAssessmentCard.test.tsx}`
- `components/text-suggestions/{insertText.test.ts,SuggestedTextarea.test.tsx}`
- `components/derm/*.test.tsx`
- `**/WaitingTable.test.tsx`, `**/AppointmentDialog.awaiting.test.tsx`

**Kit:** `packages/ui/test/Combobox.test.tsx`

**Tests missing for the findings above (to add):**
- C4-01: imported `medical_notes` is shown in the hub and on the visit strip.
- C4-02: tooth labels honour FDI on plan, summary, plan-card and dialog screens.
- C4-03: check-in on another day is refused.
- C4-04: stale encounter update → 409.
- C4-06: perio fixture without bleeding or margins.
- C4-12: ticket on a date move.
- C4-13: undo with dermatology records.
- C4-14: status change on a completed visit.
