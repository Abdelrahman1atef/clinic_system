# MVP amendment v1.51 — Prescriptions (feature 053)

Text to merge into `docs/mvp-specification-v1.md` by task T001, before any code. It assumes 048–052 took v1.46–v1.50 and
that §27 is the last numbered section; if one of them added §28, this becomes the next free number. Rules marked
*(1b)* are built by phase 1b of the feature.

## A. Document Version entry (top of the file)

> **Document Version:** 1.51 (1.51 — 2026-10-28, feature 053 (prescriptions, clinic feedback 2026-10-28; owner decisions
> 2026-10-28, phase 1 — pharmacy sending is phase 2): new **§28 *Prescriptions*** — module `core.prescriptions` on every
> plan; a per-clinic drug catalogue seeded for dental clinics (no controlled drugs); prescriptions drafted and issued in a
> visit (In-progress, or Completed the same local day) by its provider with a licence number, several per visit, linked to
> the visit's diagnoses, numbered `RX-YYYY-NNNNN` at issue, immutable once issued (cancel with a reason, *Correct* = cancel
> + copy); safety warnings (allergy, condition, medication, pregnancy, duplicate class, dose, age) that never block a match
> but need one recorded *Issue anyway* when high; a bilingual A5 print (A4 by setting) with Latin generic names, directions
> in the patient's language and a QR code; favourite sets, repeat, child dosing from the intake weight, a *Recent
> prescriptions* card and an *On course* chip, the front desk's print and send of today's prescriptions (rules RX1–RX22,
> entities, endpoints); §5 `Organization.prescription_paper_size`; §6 a provider's licence number and specialty edited in
> Admin → Users; §7 `Patient.allergy_status`, `pregnancy_status` / `_on` / `pregnancy_due_on`, summary key and timeline type
> `prescription`; §9 rule 16 *Prescription* section, rule 21 next steps; §13 template type `prescription` and three
> placeholders, related type `prescription`; §16 report kind `prescription`; §19 tables and indexes; §20 *Prescriptions*
> and *Drug Catalog* rows, note (f); §21 *Prescriptions* edge cases; §22 step; §23 note; §25 export / deletion classes.)

## B. New section

## 28. Prescriptions

*v1.51, feature 053.* Prescribing is clinical work in scope; sending a prescription to a pharmacy, national
e-prescription platforms, insurance claims and controlled drugs stay out (§23). The rule content (drug list, sets, the
safety table, doses) ships for review by a named clinician before release (owner item); the platform can pause the module
with its global flag until then.

### 28.1 Module and entities

- **RX1** — Module `core.prescriptions` (kind *records*, specialty core) owns the resources `prescriptions` (read, write,
  print) and `drug_catalog` (write); every plan carries it (§25 P31–P33). Not entitled: no prescription screen; reads still
  answer; writes 403 `errors.module_not_entitled`.

| Entity | Key fields |
|---|---|
| `DrugCatalogItem` | `seed_key`, `generic_name` (Latin INN) / `generic_name_ar`, `brand_names`, `search_text`, `form`, `strength` (+ `strength_mg`, `strength_per_ml`), `route`, `atc_code`, default dose / unit / frequency / days / directions EN-AR, `max_daily_mg_adult`, `min_age_years`, paediatric mg/kg limits, `safety_classes`, `pregnancy` (none / caution / avoid), `controlled`, `is_system`, `is_active` |
| `Prescription` | branch, patient, visit (required), prescriber, `status` (draft / issued / cancelled), `number`, `verification_code`, `issued_at`, cancel fields, `supersedes_id`, `payment_route` (cash / insurance), `coverage_snapshot`, `patient_age_months`, `weight_kg` / `weight_on`, `allergies_snapshot`, `allergy_status_snapshot`, `prescriber_snapshot`, `print_language`, `notes`, `safety_acknowledgements`, `deleted_at` (drafts) |
| `PrescriptionItem` | `position` (1–10), catalogue entry (optional) + snapshots (generic names, form, strength, route, classes), `dose` + `dose_unit`, `frequency` (once_daily, bid, tid, qid, q4h, q6h, q8h, q12h, at_bedtime, stat), `prn` + `prn_reason`, `duration_days` (1–90), `quantity` + `quantity_unit`, `mg_per_kg`, directions EN / AR, `substitution_allowed`, `indication` |
| `PrescriptionDiagnosis` | prescription, visit finding (kind diagnosis), snapshot `code`, `name`, `name_ar` |
| `PrescriptionSet` *(1b)* | owner user (none = clinic-wide), `name` / `name_ar`, `diagnosis_codes`, `items` (1–10, validated), `seed_key`, `position`, `is_active`, soft delete |

### 28.2 Rules

- **RX2** — **When**: a draft is created, edited and issued only in a visit that is In-progress, or Completed on the same
  day in the organisation's time zone; a reopened visit (§9 rule 25) counts as In-progress. Otherwise 409
  `prescription.visit_closed`. Writes follow §6 rule 35 (the member's branches; another branch → 404).
- **RX3** — **Who**: the Doctor writes on visits they provide (scope own); Owner and Admin on any visit. **Issuing** needs
  the signed-in user to be a provider (`is_provider`) with a `license_number` — else 403 `errors.providers_only` /
  `prescription.license_required`; drafts may be saved without a licence. The issuer becomes the prescriber.
- **RX4** — **Several per visit**; each is numbered on its own.
- **RX5** — **Diagnoses**: only diagnosis-kind findings of the same visit can be linked (else 422); the visit's confirmed
  primary diagnoses are pre-selected; the code and names are copied on the link. A finding removed later is dropped from a
  draft; an issued prescription keeps its copy. An insurance-route prescription without a diagnosis gets a caution.
- **RX6** — **Items**: 1–10. From the catalogue (active, not controlled) or typed (generic name, form, strength); name,
  form, strength, route and classes are copied, so catalogue edits never change a prescription. `duration_days` is required
  unless the frequency is `stat`; `prn_reason` is required with `prn`. The quantity defaults to `quantityFor(dose, frequency,
  days, form, strength)` and may be changed.
- **RX7** — **Issue**: compare-and-set from `draft` (0 rows → 409 `stale_update`); then, in the same transaction, the number
  `RX-YYYY-NNNNN` (yearly per organisation, the year of `issued_at` in the organisation's time zone) and an 8-character
  verification code (unique per organisation); then the snapshots: age in months, weight and its date when known or used,
  allergies and their status, coverage (insurer, member number, policy, card expiry) on the insurance route, prescriber
  name / specialty / licence. The payment route defaults from the patient's current coverage file type.
- **RX8** — **Immutable once issued**: no edit (409 `prescription.not_draft`). *Cancel* needs a reason (3–300) and records
  who and when; the number is never reused; a reprint carries "CANCELLED". *Correct* (only inside RX2) cancels it and opens
  a draft copy linked by `supersedes_id` in one step. A draft can be discarded (soft delete). Transitions: draft → issued,
  issued → cancelled, draft → discarded; nothing else.
- **RX9** — **Safety warnings** (`shared/prescription-safety.ts`, mirrored in the client, one published table): each draft
  answer carries `warnings` — `{ key, severity (info / caution / high), item, rule }` — from the patient's allergies (folded
  Arabic / English terms → drug classes), chronic conditions, current medications, the pregnancy flag *(1b)* and the
  chronic-condition text, age, weight *(1b)*, the other items and the patient's **running courses** (issued, not cancelled,
  `issued_at` + longest `duration_days` ≥ today). Examples (review pending): allergy class match → high; warfarin or a DOAC
  with metronidazole, miconazole oral gel or an NSAID → high; antiplatelet, methotrexate or lithium with an NSAID → high;
  ACE inhibitor / ARB / diuretic with an NSAID → caution; clarithromycin with simvastatin or atorvastatin → high; kidney
  disease, peptic ulcer or bleeding disorder with an NSAID → high; asthma with an NSAID → caution; liver disease with
  paracetamol → caution; heart valve or prosthesis → info (consider prophylaxis per guideline); a tetracycline under 8
  years or in pregnancy → high; two drugs of one class → high; a daily total above the adult maximum, an age under the
  entry's minimum → high; unknown allergy status → caution *(1b)* (before 1b: an empty list → info); a typed drug → info
  "not checked"; an expired card on the insurance route → caution (cash suggested).
- **RX10** — **Acknowledgement**: issuing with a high warning needs its key in `acknowledged` (one *Issue anyway* click;
  an optional reason ≤ 300) — else 409 `prescription.warnings_unacknowledged` with the current list. Caution and info need
  nothing. What was shown, what was acknowledged and the reason are stored and audited.
- **RX11** — **Refused outright** (never a warning): no items; a controlled or deactivated catalogue entry, or a typed
  name equal (folded) to a controlled entry's generic name; a patient who is inactive or deceased; RX2 / RX3 failures.
- **RX12** — **Controlled drugs** carry `controlled`; they are never offered or issued here (the picker shows a hint to the
  national controlled-drug platform). The seeded lists contain none.
- **RX13** — **Catalogue**: one per organisation, readable by prescribers (`prescriptions:write`) and editors. Starter
  entries (dentistry family, ≈ 30 generics) are inserted once per clinic holding a dental specialty through the specialty
  seeders (§27 DM3 seam) — never duplicated, never overwriting edits; seeded rows keep generic name, form, strength and
  route; entries are deactivated, never deleted (`drug_catalog:write`). The 10 most-used entries of the last 180 days are
  offered on focus.
- **RX14** — **Child dosing** *(1b)*: a patient under 12 years at the visit date is dosed by weight: the latest intake
  weight (§9 rule 17) of the last 30 days is used and copied (older or none → caution with *Record weight*); `doseFromWeight`
  gives mg from mg/kg, shown in mL for liquids rounded to 0.5 mL and capped at the adult single dose; a mg/kg dose outside
  the entry's range or above its daily maximum → high.
- **RX15** — **Print** (§16 report documents, light): A5, or A4 by `Organization.prescription_paper_size`; headings in
  both languages, the page direction of `print_language` (the patient's preferred language unless changed); letterhead
  (logo, clinic names, clinic licence, branch address and phone); "℞ Prescription / وصفة طبية", number and date; patient
  (name, file number, age, gender, ID when set, weight when used); insurance box on the insurance route; ICD-10 diagnoses;
  allergies ("None known" / "Not recorded" / the list); numbered items — Latin generic name, form, strength; dose ·
  frequency · days · quantity; PRN reason; "Do not substitute" when set; directions in the print language; notes;
  prescriber name, specialty and licence with signature and stamp boxes; a QR code of "RX-… · code". Report kind
  `prescription` (Prescriptions Print); *Save to documents* files it in category `prescription`.
- **RX16** — **Front desk** *(1b)*: Prescriptions Print without Read (the Receptionist) reaches only **issued**
  prescriptions of visits dated today in her branches (else 404); the Today card, waiting table and appointment dialog show
  *Prescription ready* with *Print* and *Send*. The Assistant reads and prints.
- **RX17** — **Send to the patient** *(1b)*: through §13 manual messages (Prescriptions Print + Messages Send; issued
  only; consent, contact, channel and limits as §13; a message row related to the prescription; audited). Template type
  `prescription` with `prescription_number`, `prescription_lines` (one line, items joined by " ؛ " — WhatsApp template
  parameters allow no line breaks), `verify_code` and `doctor_name`; seeded bilingual templates. No attachment or link.
- **RX18** — **Sets** *(1b)*: personal (its owner, Prescriptions Write, ≤ 50 each) or clinic-wide (Drug Catalog Write);
  ≤ 10 items; sets whose `diagnosis_codes` match the visit's codes come first, then personal, then clinic-wide. Creating a
  prescription from a set copies its items; inactive or controlled entries are skipped with a note. Six clinic-wide starter
  sets are seeded insert-only with the dental list.
- **RX19** — **Repeat** *(1b)*: a new draft in an open visit (RX2) of the same patient copies the items of an earlier
  prescription; checks run again, child doses are recomputed, diagnoses are not copied.
- **RX20** — **Patient hub**: the timeline lists issued and cancelled prescriptions (type `prescription`); *(1b)* the
  summary key `prescriptions` (last three, running courses) feeds the *Overview* card *Recent prescriptions* (*Print*,
  *Repeat* when the reader has an open visit with the patient) and the *On course: <drug> until <date>* chip of the hub
  header and the visit strip; nothing is written into `current_medications`.
- **RX21** — **Allergy status and pregnancy** *(1b)*: `Patient.allergy_status` is `unknown`, `none_known` or `listed`
  (listed whenever allergies exist; `none_known` with allergies → 422; clearing the list returns to `unknown`); existing
  patients with allergies become `listed`. `pregnancy_status` (pregnant / breastfeeding) with `pregnancy_status_on` and an
  optional `pregnancy_due_on`, offered for female patients; a pregnancy recorded more than 42 weeks ago is ignored with an
  info "confirm".
- **RX22** — **Lifecycle and support**: the tables are exported with the clinic and deleted with it (§25 L-rules, class
  DELETE); the clinical FHIR export does not include prescriptions in this version. Support sessions may read but never
  create, issue, cancel or send a prescription (§25 P49 deny list).

### 28.3 Endpoints (all under `authenticate`, validated, audited)

| Method & path | Permission |
|---|---|
| `GET /drug-catalog?q=` (most used when empty) | `prescriptions:write` or `drug_catalog:write` |
| `POST /drug-catalog` · `PUT /drug-catalog/:id` · `POST /drug-catalog/:id/activate` · `/deactivate` | `drug_catalog:write` |
| `GET /encounters/:encounterId/prescriptions` (the visit must be readable) | `prescriptions:read` |
| `POST /encounters/:encounterId/prescriptions` — items, or `set_id` *(1b)*, or `repeat_of` *(1b)* | `prescriptions:write` |
| `GET /patients/:patientId/prescriptions` (issued and cancelled) | `prescriptions:read` |
| `GET /prescriptions/:id` | `prescriptions:read`, or `prescriptions:print` within RX16 |
| `PUT /prescriptions/:id` (`expected_updated_at`) · `DELETE /prescriptions/:id` — drafts | `prescriptions:write` |
| `POST /prescriptions/:id/issue` `{ acknowledged[], ack_reason? }` · `/cancel` `{ reason }` · `/correct` | `prescriptions:write` |
| `POST /prescriptions/:id/send` `{ channel? }` *(1b)* | `prescriptions:print` + `messages:send` |
| `GET /prescription-sets?encounter_id=` · `POST` · `PUT /:id` · `DELETE /:id` *(1b)* | `prescriptions:write` (own) / `drug_catalog:write` (clinic-wide) |
| `GET /prescription-sets/manage` *(1b)* | `drug_catalog:write` |

## C. Changes in other sections

- **§5 Organization**: `prescription_paper_size` (a5 / a4, default a5; Organization Write).
- **§6 User**: `license_number` and `specialty` are edited in Admin → Users (staff details); RX3 reads the licence.
- **§7 Patient** *(1b)*: `allergy_status`, `pregnancy_status`, `pregnancy_status_on`, `pregnancy_due_on` (RX21); rule 8:
  summary key `prescriptions` (Prescriptions Read); the hub keeps its tabs (no new tab). Timeline type `prescription` (1a).
- **§9 rule 16**: the visit sections gain **Prescription** right after *Diagnosis*: count = prescriptions not cancelled,
  marked when one is issued; no summary warning (many visits need none). A *Prescribe* action on each diagnosis row opens
  it with that diagnosis linked. **Rule 21**: next steps add *Print prescription* and *(1b)* *Send to patient*; the visit
  summary report lists issued prescriptions.
- **§13**: `MessageTemplate.type` += `prescription`; placeholders `prescription_number`, `prescription_lines`, `verify_code`
  (type `prescription` also allows `doctor_name`); `Message.related_entity_type` += `prescription` *(1b)*.
- **§16**: report kind `prescription` (Prescriptions Print); saved prints use the existing category `prescription`.
- **§22**: critical path adds "the doctor issues and prints a prescription; a high warning is acknowledged".
- **§23**: *v1.51* — prescribing is in scope (§28); pharmacy sending, national e-prescription platforms, pharmacy and
  insurance claims, controlled drugs and licensed interaction databases stay out.
- **§25**: the five tables are class DELETE (exported and deleted with the clinic); module `core.prescriptions` in the
  registry (P31), on every plan.

## D. §19 indexes

| Table | Index | Type |
|---|---|---|
| drug_catalog_items | (organization_id, seed_key) where seed_key is set | Unique (*v1.51*) |
| drug_catalog_items | (organization_id, is_active); GIN (search_text gin_trgm_ops) | B-Tree, GIN (*v1.51*) |
| prescriptions | (organization_id, number) where set; (organization_id, verification_code) where set; (supersedes_id) where set | Unique (*v1.51*) |
| prescriptions | (organization_id, patient_id, issued_at desc), (encounter_id), (organization_id, branch_id, issued_at) | B-Tree (*v1.51*) |
| prescription_items | (prescription_id, position) | Unique (*v1.51*) |
| prescription_diagnoses | (prescription_id, diagnosis_id) | Unique (*v1.51*) |
| prescription_sets | (organization_id, seed_key) where set | Unique (*v1.51*, 1b) |
| prescription_sets | (organization_id, owner_user_id, is_active) | B-Tree (*v1.51*, 1b) |

Every table carries `organization_id` under forced row-level security (§25 P57–P60).

## E. §20 rows

| Resource | Action | Owner | Admin | Doctor | Assistant | Receptionist | Accountant |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Prescriptions | Read | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| Prescriptions | Write (draft, issue, cancel, correct, repeat, personal sets) | ✅ | ✅ | ✅ (a) | ❌ | ❌ | ❌ |
| Prescriptions | Print (issued only: print, save, send) | ✅ | ✅ | ✅ | ✅ | ✅ (f) *(1b)* | ❌ |
| Drug Catalog | Write (catalogue, clinic-wide sets) | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |

**Notes:** Prescriptions Read is not narrowed to own records — its lists are per patient and per visit (§7 rule 8 clinical
continuity); the visit list follows the visit's own read. Issuing also needs a provider with a licence (RX3); sending also
needs Messages Send. (f) = *v1.51*: issued prescriptions of today's visits in the member's branches (RX16).

## F. §21 Prescriptions (*v1.51*, §28)

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Two tabs issue the same draft | Compare-and-set: one issues and takes one number; the other gets 409 `stale_update` |
| 2 | The visit is cancelled with a draft and an issued prescription | The draft is discarded; the issued one stays, marked "visit cancelled" |
| 3 | A linked diagnosis is removed | Dropped from a draft; an issued prescription keeps the copied code and names |
| 4 | A catalogue entry is edited or deactivated | Issued items unchanged; a draft with a deactivated entry cannot be issued |
| 5 | The patient is inactive or deceased | Creating and issuing refused; earlier prescriptions stay readable and printable |
| 6 | The child's weight is older than 30 days or missing *(1b)* | Caution with *Record weight*; issuing stays possible |
| 7 | Insurance route with an expired card or no diagnosis | Caution; cash suggested |
| 8 | An Admin reopens the visit the next day | RX2 applies again while it is In-progress |
| 9 | The provider has no licence number | Drafts allowed; issue 403 `prescription.license_required` |
| 10 | A support session | Reads only; create, issue, cancel and send refused |
| 11 | Module not entitled (plan or global flag off) | Reads answer; writes 403 `errors.module_not_entitled` |
| 12 | Member outside the visit's branch | 404 for every write (§6 rule 35) |
| 13 | Receptionist opens yesterday's or a draft prescription *(1b)* | 404 |
| 14 | A typed (free-text) drug | Allowed with info "not checked"; refused when its name matches a controlled entry |
| 15 | Year change between draft and issue | The number takes the year of `issued_at` |
