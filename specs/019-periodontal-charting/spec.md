# Feature Specification: Periodontal Charting

**Feature Branch**: `019-periodontal-charting`

**Created**: 2026-09-29

**Status**: Draft

**Input**: User description: "Periodontal charting — implements MVP Spec §10 Module 6 (v1.12 amendment: new *Periodontal charting* subsection — PerioExam per patient, optionally linked to a visit, draft → completed; per permanent tooth: mobility 0–3, furcation 0–3 per entrance on multi-rooted teeth, skipped for missing/implant teeth; per site (mesio-buccal, buccal, disto-buccal, mesio-lingual, lingual, disto-lingual): probing depth, gingival margin, bleeding on probing, suppuration; clinical attachment level computed, not stored; exam summary — bleeding %, mean depth and attachment, sites ≥ 4 mm and ≥ 6 mm; compare with a previous exam), §18 (PerioExam state machine), §19 (tables and indexes), §20 (new perio_chart resource) and §21; covers phases.md Phase 3 "Periodontal charting" (was post-MVP backlog 021, pulled in by the owner 2026-09-29). Keyboard-first entry in the standard probing order; buccal and lingual graph drawn on 016's side-view artwork. Plaque/gingival indices and 2017 staging/grading are out of scope."

**Source**: the owner's decision (2026-09-29) to bring periodontal charting into the MVP roadmap as "core + history".
It was previously post-MVP backlog 021 (`specs/README.md`). Today the clinic records gum disease only as a
whole-tooth `periodontitis` condition. There is nowhere to record pocket depths, bleeding, recession, mobility or
furcation, and no way to see whether a patient's gums are improving between visits. The prototype's upstream
library (React-Advanced-Odontogram) has a perio module, which is used for ideas and vocabulary only. It is not
embedded.

**Spec sections implemented**:
- §10 Module 6: a new *Periodontal charting* subsection with its entities, rules and endpoints.
- §18: the periodontal exam state machine.
- §19: tables and indexes.
- §20: the new `perio_chart` resource.
- §21: periodontal edge cases.
- §17: every write is audited.
- §7: the patient timeline shows completed exams.

**phases.md items covered**: Phase 3 "Periodontal charting" (added by the roadmap commit).

**MVP spec amendment (v1.12, applied before planning — constitution I)**:
- The entities `PerioExam`, `PerioToothReading` and `PerioSite`.
- Rules: permanent teeth only; skipped teeth; furcation entrances per tooth type; the computed attachment level; the
  summary; completion; compare.
- The endpoints, the §18 state machine, the §19 indexes, the §20 rows and the §21 edge cases.
- The §23 note that plaque/gingival indices and staging/grading remain out of scope.

**Out of scope**:
- Plaque and gingival indices (O'Leary, PI/GI) and keratinised gingiva width.
- 2017 AAP/EFP staging and grading suggestions.
- Peri-implant indices.
- Periodontal charting of primary teeth.
- Voice entry.
- Printing or exporting the perio chart.
- Automatic treatment plans from perio findings.

## Clarifications

### Session 2026-09-29

- Q: How is the gingival margin signed? → A: **Recession positive**. A margin apical to the cemento-enamel junction
  is positive; a margin coronal to it (swelling or overgrowth) is negative. Clinical attachment level = probing
  depth + gingival margin.
- Q: Who may type values into an exam? → A: **Owner, Admin, Doctor and Assistant**. The assistant types while the
  dentist probes.
- Q: How are depths of 10 mm or more typed? → A: **A prefix key**: `+` then a digit gives 10 plus that digit (`+2` =
  12, up to `+5` = 15). A single digit stays one keystroke.
- Q: Can a completed exam be corrected? → A: **Owner or Admin reopen it to draft** (audited), as with visits. It is
  corrected and completed again, which fixes a new summary.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Record a periodontal exam quickly with the keyboard (Priority: P1)

The dentist probes and calls out numbers while the dentist or an assistant types them. The entry screen follows
the standard probing order:
1. upper teeth, cheek side, from the patient's upper right to upper left;
2. back along the palate side;
3. lower teeth, tongue side, from lower left to lower right;
4. back along the cheek side.

Each typed depth fills the current site and moves to the next. Single keys mark bleeding or pus on the site just
entered. Missing teeth are skipped automatically. The exam is saved as it goes, so nothing is lost if the screen is
closed.

**Why this priority**: perio charting is only practical if entry keeps up with the dentist's probing. A full mouth
is 168 sites.

**Independent Test**: start an exam for an adult patient with two missing teeth and type depths for all sites of
the upper cheek side with the keyboard only. The cursor visits the teeth in order, skips the missing ones, and every
value is saved.

**Acceptance Scenarios**:

1. **Given** a patient with a dental chart, **When** the user starts a new periodontal exam, **Then** it opens as a
   draft for today. Teeth that are missing on the chart are marked skipped, and the cursor is on the first site of
   the first present upper-right tooth, cheek side.
2. **Given** the cursor on a site, **When** the user types a depth, **Then** it is stored for that site and the
   cursor moves to the next site in the probing order, including across teeth and from one side to the other.
3. **Given** a site just entered, **When** the user presses the bleeding key or the pus key, **Then** that site is
   marked (pressed again, unmarked), and the cursor does not move.
3a. **Given** the cursor on a site, **When** the user types `+` then `2`, **Then** 12 mm is stored and the cursor
   advances.
4. **Given** a tooth, **When** the user types its mobility (0–3) or a furcation grade (0–3) on an entrance that
   tooth has, **Then** it is stored. Furcation is only offered on multi-rooted teeth, at their entrances.
5. **Given** the user moves past a tooth, **When** its values changed, **Then** the tooth is saved. A failed save
   is shown on that tooth and retried, and the typed values are never lost from the screen.
6. **Given** the entry screen, **When** the user uses the arrow keys or clicks a site, **Then** the cursor moves
   there; the numbers are left-to-right in both languages.
7. **Given** a skipped tooth, **When** the user un-skips it (for example to probe an implant), **Then** its sites
   become enterable.

---

### User Story 2 - See the gums: graph and summary (Priority: P1)

While and after entering, the dentist sees:
- a graph of the cheek side and the tongue side, drawn on the same realistic tooth pictures as the Advanced chart
  (016);
- the gum line and the pocket depth line, with deep pockets highlighted;
- bleeding and pus points, furcation marks and mobility numbers;
- a summary: the share of sites that bleed, average pocket depth, average attachment loss, and how many sites are 4
  mm or deeper and 6 mm or deeper.

**Why this priority**: the numbers alone are hard to read. The graph and summary are what the dentist shows the
patient and uses to decide on treatment.

**Independent Test**: on an exam with known values, the graph shows deep pockets highlighted where depth ≥ 5 mm,
and the summary shows the expected bleeding %, averages and counts.

**Acceptance Scenarios**:

1. **Given** an exam with values, **When** the graph is shown, **Then** for each tooth, on both sides:
   - the gum-margin line and the pocket-bottom line are drawn at the entered sites;
   - pockets of 5 mm or more are highlighted;
   - bleeding sites show a red point and pus sites a warning-coloured point;
   - furcation grades and mobility numbers are shown;
   - skipped teeth are shown faded.
2. **Given** an exam, **When** the summary is shown, **Then** it shows:
   - bleeding on probing in % of the measured sites;
   - mean probing depth and mean clinical attachment level;
   - the number of sites at ≥ 4 mm and at ≥ 6 mm;
   - the number of mobile teeth and of teeth with furcation involvement.
3. **Given** a site with depth and gum margin, **When** attachment level is shown, **Then** it is computed from
   them (not typed).
4. **Given** the interface in Arabic, **When** the graph is shown, **Then** it keeps the patient's right on the
   viewer's left, with translated labels.

---

### User Story 3 - Complete an exam and compare over time (Priority: P2)

The dentist completes the exam, which then cannot be changed and appears in the patient's timeline with its
summary. On a later exam, they compare it with a previous one: each site shows how much the depth changed, sites
that got 2 mm or more worse or better are flagged, and the summaries are shown side by side.

**Why this priority**: the history is what makes perio charting clinically useful (response to cleaning and
therapy), but the first exam is valuable on its own.

**Independent Test**: complete two exams for a patient months apart and open *Compare*. Sites that deepened by ≥ 2
mm are flagged "worse", sites that improved by ≥ 2 mm "better", and the summary deltas are correct.

**Acceptance Scenarios**:

1. **Given** a draft exam, **When** the user completes it, **Then** it becomes completed with its summary fixed.
   The patient timeline shows it, and it can no longer be edited.
2. **Given** a draft exam, **When** the user deletes it, **Then** it disappears. A completed exam cannot be deleted.
2a. **Given** a completed exam and an Owner or Admin, **When** they choose *Reopen*, **Then** it returns to draft,
   the reopen is audited, and after correction *Complete* fixes a new summary. Doctors and assistants are not
   offered *Reopen*.
3. **Given** two completed exams, **When** the user opens *Compare*, **Then** each site shows the depth change,
   changes of ≥ 2 mm are flagged worse or better, and both summaries with their differences are shown.
4. **Given** a new draft and a previous completed exam, **When** entering, **Then** the previous depths are shown
   faintly as a reference at each site.
5. **Given** the patient profile, **When** the user opens the *Periodontal* section, **Then** it lists the exams
   (date, examiner, status, key summary figures) with *New exam* and *Compare*.

---

### Edge Cases

- **Patient without a dental chart:** the exam starts with every permanent tooth present. Nothing is skipped until
  the user skips teeth. No chart is created.
- **Child patient:** permanent teeth only. Teeth not yet erupted are skipped by the user.
- **Implants:** measured like teeth, with no furcation. Teeth that are implants on the chart are marked as implants
  in the exam, and furcation is refused for them.
- **Missing teeth:** skipped. They can be un-skipped if the chart is out of date.
- **Partly measured exam:** it can be completed. Summaries count measured sites only, and unmeasured sites are
  shown as empty.
- **Values out of range:** refused and shown on the site (depth 0–15 mm, gum margin within the allowed range,
  grades 0–3).
- **Furcation on a tooth type without that entrance:** refused.
- **Two users on the same draft:** each tooth save is last-write-wins per tooth. The screen shows when another user
  changed a tooth since it was loaded.
- **Exam linked to a visit:** the link is optional. Linking requires the visit to be of the same patient and not
  cancelled.
- **Completed exam needs a correction:** an Owner or Admin reopens it to draft, it is corrected and completed
  again. Other users see *Reopen* nowhere.
- **Previous exam for comparison has skipped teeth:** those teeth show no change.
- **Keyboard focus leaves the grid** (dialog, another tab): nothing is lost, because each tooth was saved on leaving
  it.

## Requirements *(mandatory)*

### Functional Requirements

**Exam**

- **FR-001**: Users with perio write access MUST be able to start a periodontal exam for a patient. It has:
  - a date (default today);
  - an examiner (the user if they are a provider, else chosen from providers);
  - an optional link to a visit of the same patient that is not cancelled;
  - notes.

  It starts as a draft.
- **FR-002**: An exam MUST cover the 32 permanent teeth. Teeth that are missing on the patient's chart MUST start
  skipped. Any tooth MAY be skipped or un-skipped by the user.
- **FR-003**: Per tooth, the exam MUST record:
  - mobility, grade 0–3;
  - furcation grade 0–3 per entrance, only for multi-rooted teeth:

    | Tooth | Entrances |
    |---|---|
    | Upper molars | buccal, mesial (palatal side), distal (palatal side) |
    | Lower molars | buccal, lingual |
    | Upper first premolars | mesial, distal |

- **FR-004**: Per site — mesio-buccal, buccal, disto-buccal, mesio-lingual/palatal, lingual/palatal,
  disto-lingual/palatal — the exam MUST record:
  - probing depth, whole mm 0–15;
  - gingival margin, whole mm from −5 to +10, where positive means recession (margin apical to the
    cemento-enamel junction);
  - bleeding on probing, yes/no;
  - suppuration, yes/no.

  Each value is optional until entered.
- **FR-005**: The clinical attachment level MUST be computed per site as probing depth + gingival margin, and never
  stored or typed. It is shown only where both values are entered.
- **FR-006**: Each tooth's values MUST be saved when the user moves past the tooth or leaves the screen, all sites
  of a tooth in one change. A refused or failed save MUST be shown on the tooth and MUST NOT lose the typed values.

**Entry**

- **FR-007**: The entry screen MUST be operable by keyboard alone:
  - a typed depth fills the current site and advances in the probing order: upper cheek side from the patient's
    right to left, upper palatal side back, lower tongue side from left to right, lower cheek side back;
  - skipped teeth are passed over;
  - single keys toggle bleeding and suppuration on the last entered site;
  - arrow keys move freely;
  - mobility and furcation can be entered per tooth.

  Arabic-Indic digits MUST be accepted. Depths from 10 to 15 mm are entered as `+` followed by one digit 0–5.
- **FR-008**: On a new draft, the previous completed exam's depths MUST be shown faintly as a reference at each
  site.

**Graph and summary**

- **FR-009**: The exam MUST show a cheek-side and a tongue-side graph. It uses the side-view tooth pictures of the
  Advanced chart (016), with the tongue side mirrored. Per tooth it draws:
  - the gum-margin line and the pocket-bottom line through the three sites of that side;
  - pockets ≥ 5 mm highlighted;
  - bleeding and suppuration points;
  - furcation marks and the mobility number;
  - skipped teeth faded.

  It is always drawn with the patient's right on the viewer's left.
- **FR-010**: The exam MUST show a summary over the measured sites:
  - bleeding on probing %;
  - mean probing depth and mean clinical attachment level;
  - count of sites with depth ≥ 4 mm and ≥ 6 mm;
  - count of teeth with mobility ≥ 1;
  - count of teeth with any furcation ≥ 1;
  - count of measured teeth.

**Lifecycle**

- **FR-011**: A draft MUST be completable by users with perio write access. Completing fixes the summary, records
  who completed it and when, and makes the exam read-only.
- **FR-012**: A draft that was never completed MAY be deleted (soft) by users with perio write access. A completed
  or reopened exam MUST NOT be deleted.
- **FR-012a**: Owner and Admin (the new `perio_chart:reopen` permission) MAY reopen a completed exam to draft. The
  reopen is audited, the previous summary is kept in the audit trail, and completing again fixes a new summary.
- **FR-013**: Completed exams MUST appear in the patient timeline with their date and key figures (bleeding %,
  sites ≥ 4 mm), for users with perio read access.

**Compare**

- **FR-014**: Users with perio read access MUST be able to compare two exams of the same patient. The compare view
  shows:
  - the per-site depth change;
  - flags for changes of ≥ 2 mm (worse or better);
  - both summaries with their differences.

**Access**

- **FR-015**: A new permission resource `perio_chart` MUST govern the feature:
  - **read**: Owner, Admin, Doctor, Assistant;
  - **write**: Owner, Admin, Doctor, Assistant;
  - **reopen**: Owner, Admin.

  Existing organisations' system roles MUST receive the defaults on upgrade. Every write MUST be audited, including
  each tooth save with the changed values.
- **FR-016**: The patient profile MUST have a *Periodontal* section, for users with perio read access, listing the
  exams with *New exam* (write access) and *Compare*.
- **FR-017**: All new text MUST exist in English and Arabic. Controls MUST use the design system. The entry grid
  and graph stay left-to-right; the rest mirrors.

### Key Entities

- **Periodontal exam**: one examination of one patient. It has:
  - a date and an examiner (provider);
  - an optional visit link;
  - a status (draft → completed);
  - notes;
  - a summary fixed at completion;
  - who completed it, and when;
  - timestamps and soft delete for drafts.

  It belongs to a branch and a patient.
- **Tooth reading**: one permanent tooth within an exam. It has a skipped flag, mobility, furcation grades per
  entrance and notes, and is unique per exam and tooth.
- **Site reading**: one of six sites of a tooth reading. It has probing depth, gingival margin, bleeding and
  suppuration, and is unique per tooth reading and site.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A full-mouth depth entry (28 present teeth, 168 sites) needs no mouse and at most one keystroke per
  single-digit site, plus the two-digit method for deeper sites.
- **SC-002**: A tooth's values are saved within 1 second of moving past it. 0 typed values are lost when the screen
  is closed after moving past a tooth.
- **SC-003**: The summary figures equal a hand calculation on a reference exam (100% agreement).
- **SC-004**: Comparing two exams flags 100% of sites that changed by ≥ 2 mm, and no others.
- **SC-005**: Opening an exam with its graph takes under 2 seconds on a typical clinic computer.
- **SC-006**: All new text exists in English and Arabic. Every new route passes the §20 replay, and every write
  appears in the audit log.

## Assumptions

- The probing order, site names and furcation entrances follow common periodontal charting practice.
- Deep-pocket highlighting starts at 5 mm. The ≥ 4 mm and ≥ 6 mm counts are the usual reporting thresholds. These
  are fixed values, not settings.
- A "change" in compare is the probing-depth difference at the same site. Attachment-level changes are shown but
  not flagged.
- Exams are independent of the dental chart's conditions: no periodontitis condition is created automatically.
- The examiner is a provider. Assistants may type values, but the exam belongs to the examining provider.
