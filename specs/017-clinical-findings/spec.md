# Feature Specification: Clinical Findings

**Feature Branch**: `017-clinical-findings`

**Created**: 2026-09-29

**Status**: Draft

**Input**: User description: "Clinical findings — a bilingual clinical catalogue and teeth on findings — implements MVP Spec §9 Module 5 (v1.10 amendment: Diagnosis gains a kind — diagnosis / symptom / sign / chronic condition — a certainty for diagnoses (suspected / provisional / confirmed), an optional catalogue item with an Arabic name snapshot, and tooth numbers; a chronic-condition finding is added to the patient's chronic conditions (§7) in the same change and audited; new ClinicalCatalogItem entity seeded per organisation with the dental chapter of ICD-10 (K00–K14) plus common dental symptoms, signs and chronic conditions in English and Arabic, searchable by code, English or Arabic name and synonym, clinic entries maintained by administrators, deactivated instead of deleted, free text still allowed), §7 (chronic conditions), §10 (optional *Add to chart*: a mapped finding on teeth creates tooth conditions or statuses through the existing bulk endpoints), §19 (catalogue indexes), §20 (new clinical_catalog resource: read Owner/Admin/Doctor/Assistant, write Owner/Admin) and §21; covers phases.md Phase 3 "Diagnosis management" (extension) and "Clinical findings". Uses 016's *Pick on chart* for finding teeth. The dental-chart/ prototype's diagnosis screen is a UX reference only; its code is not reused."

**Source**: owner review (2026-09-29) of a teammate's prototype diagnosis screen (`dental-chart/src/visit/`, untracked,
not product code). Today a visit records diagnoses as free-text names with an optional, free-typed code. Nothing
suggests a correct code, Arabic names are not captured, symptoms and signs have no place, a diagnosis cannot say
which teeth it concerns, and a chronic condition found during a visit must be copied to the patient record by
someone else. Doctors cannot edit patients (§20).

**Spec sections implemented**:
- §9 Module 5: Diagnosis gains a kind, a certainty, a catalogue link, an Arabic name and tooth numbers. There is a
  new rule for chronic conditions and a search endpoint for the catalogue.
- §7 Module 3: a patient's chronic conditions can grow from a visit finding.
- §10 Module 6: *Add to chart* through the existing bulk condition and bulk status actions.
- §19: the catalogue table and its indexes.
- §20: the new `clinical_catalog` resource and the `encounters:record_findings` action.
- §21: findings edge cases.
- §17: every new write is audited.

**phases.md items covered**: Phase 3 "Diagnosis management" (extension) and "Clinical findings" (added by the
roadmap commit).

**MVP spec amendment (v1.10, applied before planning — constitution I)**:
- A `ClinicalCatalogItem` entity with its business rules, endpoints and indexes.
- The Diagnosis fields `kind`, `certainty`, `catalog_item_id`, `name_ar` and `tooth_numbers`.
- A §9 rule that a chronic-condition finding adds to the patient's chronic conditions.
- A §10 note on *Add to chart*.
- The §20 rows for `clinical_catalog` and `encounters:record_findings`, with the assistant's access to in-progress
  visits of their branch.
- §21 *Clinical findings* edge cases.
- No state-machine changes.

**Out of scope**:
- Guided visit steps (018).
- Periodontal charting (019).
- The full ICD-10 classification outside dental use, SNOMED CT, and ICD-10 code validation beyond the catalogue.
- Billing codes and insurance claims (020 and later).
- Importing or exporting the catalogue.
- The prototype's autosave and its *Services / Orders* steps.

## Clarifications

### Session 2026-09-29

- Q: Which ICD-10 edition do the seeded dental codes follow? → A: **ICD-10-CM**, whose titles are public domain, K00–K14
  at billable level (for example K02.51, K02.52), with Arabic names written by the team.
- Q: In which language is a recorded chronic condition added to the patient's list? → A: **Both**, as one entry
  "English / Arabic" (for example "Type 2 diabetes mellitus / السكري من النوع الثاني"). When there is only one name,
  that name alone.
- Q: What does the findings search show before typing? → A: The clinic's **10 most used** active entries of the
  chosen kind in the last 90 days.
- Q: May assistants record symptoms and signs? → A: **Yes**. Assistants may open any **in-progress** visit of their
  branch and add, change or remove **symptoms and signs** only. The rest of the visit is read-only for them, and
  diagnoses and chronic conditions stay with doctors. This needs a new permission (§20 `encounters:record_findings`).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Record findings from a bilingual catalogue (Priority: P1)

During a visit, the dentist types part of a code, an English name, an Arabic name or a common synonym (for example
"K02", "caries", "تسوس" or "decay"). They pick the matching entry, and it is added to the visit with its code and
both names. The dentist sets whether it is the primary diagnosis and how certain it is (suspected, provisional or
confirmed), and can still type a finding that is not in the catalogue.

**Why this priority**: it is the core of the feature. Coded, bilingual diagnoses replace free text, and doctors
record them in fewer steps.

**Independent Test**: in an open visit, add "K02.52" by code, "pulpitis" by English name and "التهاب اللب" by Arabic
name. Mark one as primary and set certainties. Check the saved findings show the code and both names in both
interface languages.

**Acceptance Scenarios**:

1. **Given** an open visit, **When** the doctor types "k02" into the findings search, **Then** matching catalogue
   entries appear within a moment. Each shows its code, its name in the interface language, and the other
   language's name muted.
2. **Given** the search, **When** the doctor types an Arabic name with a different letter form (for example "اسنان"
   for "أسنان"), **Then** the same entries are found.
3. **Given** a result, **When** the doctor picks it, **Then** a diagnosis is added to the visit with the entry's
   code, English and Arabic names, and certainty *confirmed*. The first diagnosis of the visit is *primary*,
   later ones *secondary*.
4. **Given** a diagnosis on the visit, **When** the doctor changes its role or certainty, **Then** the change is
   saved with one click and audited.
5. **Given** a search with no match, **When** the doctor chooses *Add "…" as free text*, **Then** a finding with
   that name (and no catalogue link) is added, as today.
6. **Given** a completed visit, **When** anyone opens it, **Then** the findings are read-only, as today.

---

### User Story 2 - Symptoms, signs and chronic conditions (Priority: P1)

Besides diagnoses, the doctor records the patient's symptoms (what the patient reports) and clinical signs (what
the doctor observes), each in its own list on the visit. When the doctor records a chronic condition, such as
diabetes or hypertension, it is also added to the patient's chronic conditions, so it appears in the patient's
alerts on every later visit. This works even though doctors cannot edit the patient record directly.

**Why this priority**: symptoms and signs give the diagnosis its context. A chronic condition missing from the
patient alerts is a safety gap.

**Independent Test**: as an assistant, record a symptom and a sign on an in-progress visit. As the doctor, record
the chronic condition "Type 2 diabetes". Open the patient profile and a new visit; the patient alerts now include
"Type 2 diabetes mellitus / السكري من النوع الثاني".

**Acceptance Scenarios**:

1. **Given** the findings search, **When** the doctor filters by *Symptoms*, *Signs* or *Chronic conditions*,
   **Then** only entries of that kind appear, and a picked entry lands in that kind's list on the visit.
2. **Given** a chronic condition recorded on a visit, **When** it is saved, **Then** the patient's chronic
   conditions contain it. The patient profile and the next visit's alert banner show it, and the patient record
   change is audited.
3. **Given** the patient already has that chronic condition, **When** it is recorded again, **Then** no duplicate
   is added to the patient.
4. **Given** a chronic-condition finding removed from a visit, **When** the patient record is viewed, **Then** the
   condition is still there, and removing it is a patient-record edit, as today.
5. **Given** a symptom or sign, **When** it is added, **Then** it has no primary/secondary role and no certainty
   (those belong to diagnoses).
6. **Given** an assistant, **When** they open the visits list, **Then** they see the in-progress visits of their
   branch. On one of them they can add, change and remove symptoms and signs, and see everything else read-only,
   with no *Add diagnosis*, no chart actions and no *Complete visit*.
7. **Given** an assistant, **When** they try to add a diagnosis or a chronic condition, or open a completed visit,
   **Then** it is refused (the completed visit is not found, as today).

---

### User Story 3 - Findings on teeth, and onto the chart (Priority: P2)

A finding can name the teeth it concerns, picked on the chart (016) or typed. For a finding whose catalogue entry
maps to a chart condition or status (for example caries → caries, or missing tooth → *missing*), *Add to chart*
records it on those teeth of the patient's dental chart, linked to the visit.

**Why this priority**: it joins the diagnosis to the chart, so the dentist records a caries once rather than twice.
Recording the diagnosis alone is still useful, so this comes after US1 and US2.

**Independent Test**: record "K02.52 caries into dentin" on teeth 36 and 46 with *Pick on chart*, press *Add to
chart*, and see active caries on 36 and 46 on the chart, linked to this visit.

**Acceptance Scenarios**:

1. **Given** a finding on an open visit, **When** the doctor presses *Pick on chart* and picks 36 and 46, **Then**
   the finding shows those teeth in the user's notation.
2. **Given** a caries finding on teeth 36 and 46 whose entry maps to *caries*, **When** the doctor presses *Add to
   chart*, **Then** an active whole-tooth caries condition is created on each tooth, linked to the visit, in one
   all-or-nothing change.
3. **Given** a finding mapped to the status *missing*, **When** *Add to chart* is pressed, **Then** those teeth
   become missing; teeth already missing are left unchanged.
4. **Given** a user without chart-write access, or a finding without teeth or without a mapping, **When** the
   finding is shown, **Then** *Add to chart* is not offered.
5. **Given** a finding's teeth that are not on the patient's chart (for example a primary tooth on an adult-only
   chart), **When** *Add to chart* is pressed, **Then** nothing is created, and the message names the missing
   teeth.

---

### User Story 4 - Maintain the clinic's catalogue (Priority: P3)

An administrator can add the clinic's own entries: a kind, an optional code, an English and Arabic name, synonyms
and an optional chart mapping. They can correct the Arabic names and synonyms of the seeded entries, and deactivate
entries the clinic does not use, so they stop appearing in search. Nothing is ever deleted, and existing findings
keep their names.

**Why this priority**: the seeded catalogue works from day one, so upkeep matters less than recording.

**Independent Test**: as an administrator, add "Dentin hypersensitivity / حساسية العاج" as a symptom with synonyms,
then deactivate a seeded entry. The new entry is found in a visit, the deactivated one is not, and an old visit that
used it still shows its name.

**Acceptance Scenarios**:

1. **Given** the catalogue page, **When** an administrator adds an entry with a kind, English and Arabic names and
   synonyms, **Then** it is found in visit searches at once.
2. **Given** a seeded entry, **When** an administrator edits it, **Then** they can change its Arabic name, synonyms
   and chart mapping. The code, English name and kind of a seeded entry cannot be changed.
3. **Given** an entry, **When** it is deactivated, **Then** it no longer appears in visit searches. Findings that
   used it keep their code and names, and it can be reactivated.
4. **Given** a code that already exists in the clinic's catalogue for that code system, **When** another entry
   uses it, **Then** it is refused with a clear message.
5. **Given** a doctor or assistant, **When** they open the catalogue, **Then** they can browse and search it but
   not change it.

---

### Edge Cases

- **Catalogue entry changed or deactivated after use:** the finding keeps the code, English name and Arabic name it
  was saved with (a snapshot, like procedure prices).
- **Free-text finding:** no code and no catalogue link. *Add to chart* is not offered because there is no mapping.
- **Same entry twice on one visit:** allowed (for example different notes). The search marks entries already on
  the visit.
- **Chronic condition already on the patient:** compared case-insensitively with both the English and the Arabic
  name, so no duplicate is added.
- **Patient inactive (archived):** findings can still be recorded on an open visit, as today. The chronic-condition
  addition still happens, because it is part of the visit record, not a profile edit.
- **Completed or cancelled visit:** no finding can be added, changed or removed until an administrator reopens it
  (§9 rule 9, as today).
- **Doctor limited to their own visits:** they record findings only on their own visits, as today.
- **Assistant on a visit that becomes completed while open:** the next change is refused as for any completed visit,
  and the page shows the visit as no longer open.
- **Tooth numbers:** only valid stored numbers (§10: Universal 1–32 and FDI 51–85) are accepted. Duplicates are
  removed.
- ***Add to chart* on a patient without a chart:** the chart is created as for any visit (§10 rule 1) before the
  conditions are added.
- ***Add to chart* pressed twice:** it creates a second set of conditions, as the chart's own *Add condition*
  would. After use the button shows *Added to chart* for that finding during the session.
- **Organisation created after this feature:** it receives the seeded catalogue when it is created. Existing
  organisations receive it once, on upgrade.
- **Seeded entries updated in a later release:** entries the clinic edited keep the clinic's Arabic name and
  synonyms.

## Requirements *(mandatory)*

### Functional Requirements

**Catalogue**

- **FR-001**: Each organisation MUST have a clinical catalogue. Each entry has:
  - a kind: diagnosis, symptom, sign or chronic condition;
  - a code system: ICD-10 or clinic-local;
  - an optional code;
  - an English name and an Arabic name;
  - synonyms;
  - an optional chart mapping (a tooth condition type or a tooth status);
  - whether it was seeded;
  - whether it is active.
- **FR-002**: The catalogue MUST be seeded, for every existing and every new organisation, with:
  - the dental chapter of **ICD-10-CM** (K00–K14, billable codes);
  - common dental symptoms, clinical signs and chronic conditions relevant to dental care (for example diabetes,
    hypertension, bleeding disorders).

  Every entry MUST have English and Arabic names. Seeding MUST be repeatable without creating duplicates.
- **FR-003**: Seeded diagnosis entries whose meaning matches a chart condition or status MUST carry that mapping,
  for example:
  - dental caries → caries;
  - pulpitis → pulpitis;
  - necrosis of pulp → pulp necrosis;
  - periapical abscess → abscess;
  - loss of teeth → missing;
  - impacted teeth → impacted.
- **FR-004**: Search MUST match the code prefix, any word of the English or Arabic name, and synonyms,
  case-insensitively. Arabic MUST match regardless of alef forms (أ إ آ ا), ta marbuta/ha (ة ه), alef maqsura/ya
  (ى ي) and diacritics. Search MUST be filterable by kind, return only active entries, rank code and name-start
  matches first, and return at most 20 results. With nothing typed, it MUST return the organisation's 10 most used
  active entries of the chosen kind, counted from findings recorded in the last 90 days, and nothing when there are
  none.
- **FR-005**: Administrators MUST be able to:
  - add clinic entries (all fields);
  - edit clinic entries;
  - edit the Arabic name, synonyms and chart mapping of seeded entries, but not their code, English name, kind or
    code system;
  - deactivate and reactivate any entry.

  Entries MUST NOT be deleted. A code MUST be unique within the organisation and code system.
- **FR-006**: Reading the catalogue MUST require the new `clinical_catalog` read grant (Owner, Admin, Doctor,
  Assistant). Changing it MUST require `clinical_catalog` write (Owner, Admin). Existing organisations' system roles
  MUST receive the default grants of every pair this feature adds (FR-006, FR-014a) on upgrade. Grants an
  administrator changed before are left untouched.

**Findings on a visit**

- **FR-007**: A visit finding MUST have a kind (diagnosis, symptom, sign or chronic condition), defaulting to
  diagnosis. Every finding recorded before this feature is a diagnosis.
- **FR-008**: Diagnosis findings MUST additionally have a role (primary/secondary, as today) and a certainty
  (suspected, provisional or confirmed; *confirmed* when not given). Other kinds MUST NOT carry a role (it is not
  shown or stored) or a certainty.
- **FR-009**: A finding added from a catalogue entry MUST keep a link to the entry and a snapshot of its code,
  English name and Arabic name. A later catalogue change MUST NOT change recorded findings.
- **FR-010**: Free-text findings MUST remain possible, with a name and optionally a code, as today.
- **FR-011**: A finding MAY carry tooth numbers: valid stored §10 numbers, with duplicates removed. They are shown
  in the user's notation.
- **FR-012**: The visit page MUST show findings grouped by kind (diagnoses first). Each group offers the search,
  preset to its kind. The search list shows code, name in the interface language and the other language's name.
  Entries already on the visit are marked. The last option is *Add "…" as free text*.
- **FR-013**: Role and certainty MUST be changeable with one click on the finding's row; each change is saved and
  audited as an update. Teeth MUST be editable with *Pick on chart* (016) on the row, or with the teeth grid in the finding's dialog. Notes and description are
  edited in the finding's dialog.
- **FR-014**: Adding, changing and removing findings MUST follow today's diagnosis rules:
  - only on an in-progress visit;
  - only by users who may update the visit (a doctor on their own visits);
  - removal is a soft delete;
  - every write is audited.
- **FR-014a**: A new permission, **record findings** on visits (`encounters:record_findings`), MUST let its holders
  add, change and remove **symptom and sign** findings on in-progress visits. It is granted by default to Owner,
  Admin, Doctor (own visits) and Assistant (every in-progress visit of their branch), and not to Receptionist or
  Accountant. Assistants holding it MUST be able to open in-progress visits of their branch in the visits list and on
  the visit page. On those visits, every other part and action stays read-only or hidden for them. Diagnosis and
  chronic-condition findings keep requiring the visit-update permission.

**Chronic conditions to the patient**

- **FR-015**: Saving a chronic-condition finding MUST, in the same change, add its name to the patient's chronic
  conditions unless an equal entry is already there. "Equal" means a case-insensitive match against the finding's
  English or Arabic name. The entry added is "English name / Arabic name", or the one name when only one exists.
  "Already there" means an existing entry equal (case-insensitive, trimmed) to the English name, the Arabic name or
  that combined form. The patient change MUST be audited as an update of the patient, with the before and after
  lists, and MUST show at once in the patient profile alerts and the visit alert banner. This MUST work for users
  who may record findings even without the patient-update grant.
- **FR-016**: Removing or editing a chronic-condition finding MUST NOT remove or rename anything in the patient's
  chronic conditions.

**Add to chart**

- **FR-017**: A finding with teeth, whose catalogue entry maps to a tooth condition or status, MUST offer *Add to
  chart* on an in-progress visit to users with chart-write access.
  - **Condition mapping**: creates one active, whole-tooth condition of that type on each tooth, linked to the visit,
    with the finding's severity (or *moderate* when none). All-or-nothing, one audit entry per condition.
  - **Status mapping**: sets that status on each tooth. Teeth already at it are unchanged, and there is one audit
    entry per changed tooth.

  Both use the existing chart actions (§10 rule 9) with no new server rule.
- **FR-018**: When some of the finding's teeth are not on the patient's chart, *Add to chart* MUST create nothing
  and name the missing teeth.

**Cross-cutting**

- **FR-019**: The visit entry on the patient timeline MUST list the visit's diagnoses, primary first, in the
  interface language when an Arabic name exists.
- **FR-020**: Every new text MUST exist in English and Arabic, and every new control MUST use the design system and
  mirror in Arabic. The search box is a new design-system primitive, with keyboard support (arrows, Enter, Escape)
  and screen-reader announcements.
- **FR-021**: Every new route MUST be guarded per §20 and audited per §17.

### Key Entities

- **Clinical catalogue item**: one entry of an organisation's catalogue. It has:
  - a kind, a code system and an optional code (unique per organisation and code system);
  - an English name and an Arabic name;
  - synonyms and a normalised search text;
  - an optional chart mapping (tooth condition type or tooth status);
  - whether it was seeded, and whether it is active;
  - timestamps.

  It belongs to an organisation.
- **Diagnosis (extended; shown as "finding")**: today's diagnosis, plus:
  - a kind;
  - a certainty (diagnoses only);
  - an optional link to a catalogue item;
  - an Arabic-name snapshot;
  - tooth numbers.

  It still belongs to a visit and a patient.
- **Patient chronic conditions**: the existing list on the patient, which grows when a chronic-condition finding is
  recorded.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Recording a coded diagnosis from the catalogue takes at most 4 steps from the visit page (type 2–4
  characters, pick, and optionally set certainty). The free-typed dialog today takes 6 or more.
- **SC-002**: 95% of searches for a seeded entry by code prefix, English word, Arabic word (any letter form) or
  synonym list that entry in the top 5 results.
- **SC-003**: Search results appear within 0.5 seconds of typing for a catalogue of up to 1,000 entries.
- **SC-004**: 100% of chronic-condition findings recorded by a doctor appear in the patient's alerts on the next
  visit, with no patient-record edit by anyone else.
- **SC-005**: A two-tooth caries diagnosis reaches the chart in 1 additional step (*Add to chart*), with 0 retyped
  teeth.
- **SC-006**: 0 recorded findings change their displayed code or names when their catalogue entry is later edited
  or deactivated.
- **SC-007**: All new text exists in English and Arabic, every new route passes the §20 replay, and every write
  appears in the audit log.
- **SC-008**: An assistant records a patient's symptom on an in-progress visit in at most 4 steps from the visits
  list, with no doctor involvement.

## Assumptions

- ICD-10-CM titles are public domain, so they can be shipped. The Arabic names are written by the team and reviewed
  by the owner before release.
- The seed covers dental use: ICD-10-CM K00–K14 billable codes plus about 20–30 common symptoms, signs and chronic
  conditions each. It is not the full classification.
- The same catalogue serves every branch of an organisation.
- Diagnoses and chronic conditions keep today's permissions: doctors (own visits), administrators and owners.
  Symptoms and signs may also be recorded by assistants (FR-014a). Receptionists and accountants record none.
- *Add to chart* is an explicit button; nothing is added to the chart automatically.
- Severity for *Add to chart* comes from the finding, else *moderate*.
- "Most used" is counted per organisation over findings linked to a catalogue entry; free-text findings do not
  count.
