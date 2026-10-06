# Feature Specification: Clinical Depth and Patient Hub

**Feature Branch**: `021-clinical-depth-patient-hub`

**Created**: 2026-10-01

**Status**: Draft

**Input**: User description: "Clinical depth and patient hub — one feature (owner decision 2026-10-01) that (A) adds to the dental chart every clinically meaningful feature of ZoliQua/React-Advanced-Odontogram, (B) adds to periodontal charting every feature of periodontalchart-online.com (perio-tools, Ramseier, Bern), (C) redesigns the patient profile into a patient hub that makes all of this detail easy to reach, (D) fixes the appointment ↔ visit ↔ patient cycle end to end for receptionist, assistant, doctor and owner, and (E) adds print/PDF/images, data exchange and research analytics. Implements MVP Spec amendment v1.16 (v1.15 is reserved for 020-front-desk-intake, which this feature builds on and whose visit intake it shows): §7, §8, §9, §10 (chart and periodontal charting), §16, §17, §18, §19, §20 and §21. Covers phases.md Phase 2 "Patient profile page" and "Check-in flow"; Phase 3 "Dental Chart UI (Odontogram)", "Tooth conditions & procedures", "Clinical encounter UI", "Follow-up scheduling" and "Periodontal charting" (extensions); Phase 6 "UI/UX polish" (partial). Also in scope: printable PDF and images, HL7 FHIR R4 / CSV / XLSX / QR exchange with anonymisation, and research analytics (3D periodontal surface model, examiner calibration, before/after statistics, microbiology). Out of scope: billing (022), third-party AI services, vendor PDF import, languages other than English and Arabic, dark mode. The side-view artwork keeps coming from the MIT port; the package is never embedded." (The full prompt is kept in the feature's commit message and in `specs/README.md`.)

**Source**: the owner's request of 2026-10-01: take *every* feature of two references — the open-source odontogram
library React-Advanced-Odontogram (RAO) and the online periodontal chart periodontalchart-online.com (perio-tools by
Prof. C. A. Ramseier, University of Bern) — and add them to the system; change the patient details screen so that
all of this detail is easy to reach; and make sure the visit and appointment cycle is handled correctly in every
user story. The owner chose one feature (not several), kept 020 (front-desk intake) as its own feature, chose every
optional extra (print/PDF/images, staging and recall, orthodontic markers, research analytics) and asked to stop
before implementation. Later the same day the owner added notes (in Arabic) for the clinic workspace — a doctor
dashboard with the waiting list, a control bar that is always visible, and the patient, visit-and-file and doctor
cards shown before a visit is opened, including insurance coverage and a follow-up window. They are Part F
(US16–US21, clarification session 2).

Two research inventories were made for this spec (2026-09-30): about 45 per-tooth fields of RAO (main branch,
release v2.6.0) and about 90 features of periodontalchart-online (manual v1.0 of 2026-03-23 and its scripts).
Features 016 (Advanced chart), 017 (clinical findings) and 019 (periodontal charting) already cover the core of
both. This feature adds the rest. A codebase survey of the patient profile, the visit page and the appointment
dialog (master at `8e1eb02`) supplied the gaps listed under *Problems today*.

**Problems today** (verified in the code):
- The patient profile has no visits section, no upcoming-appointments card and no periodontal summary at the top.
  The patient's name and alerts scroll away. The timeline is a modal limited to 50 items and its appointment items
  cannot be opened. Balance is a placeholder at the bottom.
- A tooth's history is split: conditions and procedures are in the tooth panel (visit numbers are plain text, not
  links), findings that name the tooth, perio readings and images are elsewhere.
- The visit page does not link to the patient or the appointment. Its alerts scroll away. Once a visit is
  completed the follow-up can no longer be booked from it, and the follow-up notes are lost on the way to the
  booking. After *Complete visit* there is no next step.
- An appointment does not show its visit and a visit does not show its appointment. A cancelled visit leaves its
  appointment *in progress*. Front desk can complete an appointment while its visit is still open. A doctor's
  walk-in visit never appears on the calendar. A past no-show cannot be rebooked from the dialog. There is no view
  of the day's patients (who is waiting, who is in the chair).
- The perio exam page shows no patient name and no alerts (spec §21 Patient #3), and *Back to patient* lands at
  the top of the profile.

**Spec sections implemented**:
- §7 Module 3: the patient hub (pinned header, clinical snapshot, visits and appointments, inline timeline,
  per-tooth history), rule 7 alerts.
- §8 Module 4 and §18: appointment ↔ visit links, the Today board, the cancelled-visit and open-visit rules, the
  doctor's walk-in appointment, rebooking a past no-show.
- §9 Module 5: the visit page's patient strip, links, periodontal card, summary rows, follow-up after completion and
  next steps; findings laterality and chart-derived suggestions.
- §10 Module 6: chart depth (diagnostic detail, restorations and materials, prosthetics, endodontic states, failed
  work, peri-implant status, mobility, orthodontic markers, small tooth states, productivity) and periodontal depth
  (indices, recession set, exam type, entry options, graph and history, staging and grading, recall interval,
  stability report, voice entry, microbiology, calibration).
- §6 rule 9: new per-user interface preferences.
- §16: generated reports filed as patient documents.
- §17: audit of every new write, export and import.
- §19: new tables and indexes.
- §20: new permission rows.
- §21: edge cases.

**phases.md items covered**: Phase 2 "Patient profile page" (hub) and "Check-in flow" (Today board); Phase 3
"Dental Chart UI (Odontogram)" and "Tooth conditions & procedures" (extensions), "Clinical encounter UI" and
"Follow-up scheduling" (extensions), "Periodontal charting" (extension); Phase 6 "UI/UX polish" (partial). A line is
added to `phases.md` when this feature is planned.

**MVP spec amendment (v1.16, applied before planning — commits `e1260f4`, `3c5a027`, `3c3388d`, `03378aa`; constitution I)**:
- §7: the patient hub layout, the per-tooth history, the clinical snapshot.
- §8 / §18: the appointment ↔ visit link, the Today board, two appointment rules (cancelled visit, open visit) and
  the doctor's walk-in appointment.
- §9: visit page rules, findings laterality, chart-derived suggestions.
- §10: the new tooth condition detail, materials, procedure kinds, tooth states, mobility, orthodontic markers;
  the periodontal additions and their rules; staging, grading and recall; microbiology; calibration.
- Part F: §5 logo upload and follow-up window, §6 staff details and alerts, §7 photo, nationality, insurance
  companies, coverage and search, §8 dashboard and booking type, §9 visit category and closed cases.
- §6 rule 9, §15 note, §16, §19, §20, §21 and §23 (what stays out).

**Builds on**: 016 (chart styles, *Pick on chart*), 017 (findings and the clinical catalogue), 018 (guided visit),
019 (periodontal charting) and 020 (front-desk intake: the visit intake and the receptionist's follow-up list).
020 must be implemented before this feature; on 2026-10-01 it is spec-only, so its clarify, plan, tasks and
implementation come first (owner action).

**Out of scope**:
- Billing, invoices, payments and the patient balance (022). The hub keeps a place for them but shows nothing
  until billing exists.
- Sending patient data to third-party AI services (the reference's "AI report").
- Reading a specific vendor's PDF chart layout.
- Interface languages other than English and Arabic; dark mode (a later feature — the top bar shows no light/dark
  button until it ships), colour themes and chart spacing or colour settings.
- Stored notifications and messages (communication, 023): the top bar's bell shows alerts worked out from existing
  data only.
- Insurance claims, approvals and any connection to insurance companies; this feature only records the patient's
  file type and coverage.
- The library's developer features (plugins, composable parts, browser-only storage, guided tour, numbering debug
  view).
- A general health questionnaire beyond the patient's existing medical lists and 020's intake.
- Periodontal charting of primary teeth (unchanged from 019).

## Clarifications

### Session 2026-10-01

- Q: How should the patient page show its eight sections? → A: **Tabs, one at a time.** A pinned header and a tab
  bar; only the chosen tab is shown and loaded; the address carries the tab; *Overview* is the default.
- Q: Who may turn on voice dictation, given some browsers send audio to their vendor for recognition? → A: **The
  Owner enables it for the organisation (off by default, with a notice); then each user opts in.**
- Q: Who may export clinical data with identifiers kept? → A: **Owner and Admin.** Doctors may export only
  anonymised data of their own patients; cohort (multi-patient) exports are always anonymised; import is Owner and
  Admin only.
- Q: Where are the periodontal risk factors stored? → A: **On each periodontal assessment**, dated, pre-filled from
  the patient's previous assessment; the patient record gains no new fields.
- Q: Where does the *Today* board live? → A: **It is the home page** for every user who may read appointments
  (it replaces today's placeholder dashboard for them) and is also a *Today* view on the Appointments page; users
  without appointment access keep the existing dashboard. Reporting (025) later adds its metrics above the board.
  *(Refined by session 2 below: the board is the waiting list at the bottom of the new clinic dashboard.)*

### Session 2026-10-01 (2) — the owner's clinic-workspace notes

The owner added notes (in Arabic) for the dashboard, a persistent top bar and the cards shown before a visit is
opened. Decisions:

- Q: Where do these notes go? → A: **Into 021**, as Part F *Clinic workspace* (US16–US21). Billing (022) later fills
  the debt and the doctor's income.
- Q: When is the file type and insurance data recorded? → A: **Now, in 021**: each patient has a current coverage
  (cash, discount or insurance with its details), recorded by the front desk; billing applies it later.
- Q: Is dark mode included? → A: **No — a later feature.** The top bar shows no light/dark button until it ships.
- Q: How is a new consultation told apart from a follow-up? → A: **A per-clinic window**: a visit within N days
  (clinic setting, default 14) of the patient's last new consultation with the same doctor is a follow-up, unless
  the doctor closed that case; otherwise it is a new consultation.

## User Scenarios & Testing *(mandatory)*

The stories are grouped into six parts. Each story can be built, tested and shown on its own.

- **Part C — Patient hub** (US1, US2)
- **Part D — Appointment and visit cycle** (US3, US4)
- **Part F — Clinic workspace** (US16–US21: dashboard, top bar, pre-visit cards, coverage, follow-up window,
  search) — built right after Part D
- **Part A — Dental chart depth** (US5–US8)
- **Part B — Periodontal depth** (US9–US12)
- **Part E — Print, exchange and research** (US13–US15)

### User Story 1 - The patient hub shows everything about the patient one click away (Priority: P1)

A doctor opens a patient. A header stays pinned at the top: photo initials, name in both languages, patient number,
age and gender, phone, status, allergy / chronic condition / medication alerts, the next appointment and the
periodontal status (last exam date, bleeding %, stage and grade, recall due). Under it, a tab bar leads to
*Overview*, *Visits*, *Appointments*, *Chart*, *Periodontal*, *Plans*, *Documents* and *Timeline*; one tab is shown
at a time, each one click away and each with its own link that can be bookmarked or shared. *Overview* is a clinical snapshot: active
conditions by type, open findings that are still suspected or provisional, chronic conditions, the latest intake,
active plans with progress, the last perio summary with its trend, the last visits, upcoming appointments and
recent documents. Every item opens its source. Each role sees only what it may read.

**Why this priority**: the owner's main complaint is that the detailed information is hard to reach. Every other
story adds detail that the hub must surface.

**Independent Test**: open a patient with visits, plans, a chart, two perio exams and documents. Check the pinned
header while scrolling, reach every section in one click, follow each snapshot item to its source, then open the
same patient as a receptionist and see only the non-clinical parts.

**Acceptance Scenarios**:

1. **Given** a patient with allergies, **When** any user scrolls the hub, **Then** the name, number, age, gender and
   alert chips stay visible at the top.
2. **Given** the hub, **When** the user picks a tab, **Then** only that section is shown (the others are not
   loaded until opened), the address changes to that tab's link, and opening that link later lands on the same tab.
3. **Given** a patient with two completed perio exams, **When** the hub opens, **Then** the header shows the last
   exam's date, bleeding %, confirmed stage and grade (if any) and the recall due date, and the snapshot shows the
   change since the exam before.
4. **Given** the *Visits* section, **When** it loads, **Then** it lists every visit (date, provider, status,
   complaint, number of findings and procedures) newest first, filterable by status and provider, and each row
   opens the visit.
5. **Given** the *Timeline* section, **When** it loads, **Then** items of every type are listed with type filters
   and *Load more* (no fixed cap), and every item — appointments included — opens its source.
6. **Given** a receptionist, **When** they open the hub, **Then** they see the header, alerts, appointments, the
   intake values they recorded and the documents they may see, and no chart, perio, findings, plans' clinical
   content or visit content.
7. **Given** an inactive or deceased patient, **When** the hub opens, **Then** the status is shown in the header and
   actions that cannot apply (book, start visit, new exam) are not offered.

---

### User Story 2 - Everything about one tooth in one place (Priority: P1)

From any tooth — on the chart, in the perio grid, in a visit or in the hub — the user opens the tooth's history: a
single list, newest first, of its status changes, conditions with their lifecycle, procedures, findings that name
the tooth, planned work, perio readings from every exam (deepest pocket, bleeding sites, mobility, furcation,
recession) and the images tagged with it. Each entry links to the visit, plan, exam or document it came from.

**Why this priority**: clinicians decide about a tooth by looking at its whole story; today it is scattered over
five places.

**Independent Test**: for a tooth with a filling, a later crown, a finding, a planned item, readings in two perio
exams and an X-ray, open the history from the chart and from the perio grid and follow each link.

**Acceptance Scenarios**:

1. **Given** a tooth with records of several kinds, **When** its history opens, **Then** every record is listed in
   date order with its kind, a short description in the chart's notation and a link to its source.
2. **Given** the history, **When** the user filters by kind (conditions, procedures, findings, plans, perio, images),
   **Then** only those entries are listed.
3. **Given** two perio exams, **When** the history shows them, **Then** the change in deepest pocket and bleeding
   sites between them is marked improved, stable or worse.
4. **Given** a user who may not read plans or documents, **When** the history opens, **Then** those entries are
   left out without an error.

---

### User Story 3 - The appointment and visit cycle works end to end (Priority: P1)

The front desk and the doctors share a *Today* board — the waiting list of their home dashboard (US16): for the selected day
and branch, every booked patient by
provider, grouped as *Not arrived*, *Waiting* (checked in, with time waiting), *In chair* (visit open, with time
elapsed) and *Done*. From a card the receptionist checks the patient in, records the intake (020) and marks a
no-show; the doctor starts or opens the visit with one click. An appointment shows its visit and a visit shows its
appointment. A cancelled visit sends its appointment back to *Checked in*, so the doctor can start again or the
desk can mark a no-show. An appointment whose visit is still open cannot be completed from the appointment dialog.
A doctor's walk-in visit creates a checked-in appointment for now, so it appears on the calendar and the board. A
past no-show or cancelled appointment is rebooked through the booking dialog, pre-filled with the patient,
provider, service and duration at the next free time.

**Why this priority**: the owner asked that every step of the appointment and visit cycle is handled correctly for
every role; today the two records drift apart and dead ends exist.

**Independent Test**: book, check in, record intake, start, cancel and restart a visit, complete it, and rebook a
no-show — watching the board, the calendar, the appointment dialog and the visit page stay in step at each move.

**Acceptance Scenarios**:

1. **Given** today's appointments, **When** the board opens, **Then** each patient is in the right group for their
   status, waiting and elapsed times are shown, and the board refreshes on its own within one minute of a change.
2. **Given** a checked-in patient, **When** the doctor chooses *Start visit* on the board card, **Then** the visit
   opens and the card moves to *In chair*.
3. **Given** a started visit, **When** the appointment is opened in the dialog, **Then** it shows *Open visit*, and
   the visit page shows the appointment's number as a link back.
4. **Given** an appointment whose visit is open, **When** someone tries *Complete* in the appointment dialog,
   **Then** it is refused with the reason and a link to the visit.
5. **Given** an open visit, **When** it is cancelled, **Then** its appointment returns to *Checked in* and the board
   shows the patient as *Waiting* again.
6. **Given** a doctor who starts a walk-in visit from the hub, **When** the visit opens, **Then** a checked-in, then
   in-progress appointment of source *walk-in* exists for that doctor at the current time and appears on the
   calendar and the board.
7. **Given** a no-show from last week, **When** someone chooses *Rebook*, **Then** the booking dialog opens
   pre-filled with the patient, provider, service and duration at the next available time, and the new appointment
   is linked to the old one.
8. **Given** a doctor (own scope), **When** they open the board, **Then** they see their own patients first and may
   switch to the whole branch only if their role allows it.

---

### User Story 4 - The visit page and every clinical page keep the patient in view (Priority: P1)

The visit page pins a patient strip under its step bar: name (a link to the hub), age, gender, alerts, the intake
values from 020 and the appointment (a link). The *Chart* step has a periodontal card listing the exams linked to
this visit and the patient's last completed exam with its summary, with *New exam* and *Open*. The visit summary
lists perio and documents as soft rows. After *Complete visit*, a *Next steps* panel offers *Book follow-up* (still
allowed after completion, with the follow-up notes carried to the booking), *Back to Today*, *Print visit summary*
and, when billing exists, *Create invoice*. The perio exam, perio compare and treatment plan pages show the same
patient strip with alerts, and every *Back* returns to the section of the hub it came from.

**Why this priority**: §21 Patient #3 requires alerts on every clinical screen, and the visit is where most of the
new detail is recorded.

**Independent Test**: open a visit for a patient with an allergy and an intake, see the strip while scrolling, use
both links, record a perio exam from the Chart step, complete the visit, then book the follow-up from *Next steps*
and check the booking's notes.

**Acceptance Scenarios**:

1. **Given** a visit, **When** the user scrolls, **Then** the patient strip with alerts and intake stays visible.
2. **Given** a completed visit with a follow-up date and notes, **When** a user who may book chooses *Book
   follow-up*, **Then** the booking dialog opens with patient, provider, date, type *Follow-up* and the notes.
3. **Given** a visit completed a moment ago, **When** the page reloads, **Then** the *Next steps* panel is shown at
   the top until the user leaves the visit.
4. **Given** the perio exam page, **When** it opens, **Then** the patient's name, age and alerts are shown, and
   *Back to patient* lands on the hub's *Periodontal* section.
5. **Given** a visit with no perio exam and no documents, **When** the summary loads, **Then** the two rows say
   *None* without a warning, and nothing blocks *Complete visit*.

---

### User Story 5 - The chart records diagnostic detail (Priority: P1)

When recording a condition, the clinician can give its detail: pulp state (normal, reversible pulpitis,
irreversible pulpitis, necrosis); apical state (symptomatic or asymptomatic apical periodontitis, acute or chronic
apical abscess, condensing osteitis) and lesion type (granuloma, cyst, abscess); resorption type (internal,
external cervical); discoloration cause (tetracycline, fluorosis, non-vital, extrinsic, other); root caries
activity (active, arrested, active cavitated); and for caries, per surface, an ICDAS code 0–6 and an optional
radiographic depth (E1, E2, D1, D2, D3), plus *secondary* (under or next to a restoration) and *under crown*. Both
chart styles draw the detail (for example, depth shown by fill strength, a secondary caries ring at the
restoration edge), and the tooth panel and tooltip name it in words.

**Why this priority**: treatment decisions depend on this detail (reversible vs irreversible pulpitis, enamel vs
dentine caries); today the chart merges them.

**Independent Test**: record each detail on a tooth, see it drawn in Basic and Advanced styles and named in the
panel, and check older conditions without detail still display as before.

**Acceptance Scenarios**:

1. **Given** a caries condition on surfaces M and O, **When** the clinician sets ICDAS 2 on M and ICDAS 5 with D2 on
   O, **Then** each surface keeps its own values and the chart draws them differently.
2. **Given** a tooth with a filling on O, **When** caries is recorded on O as *secondary*, **Then** it is drawn at
   the filling's edge and listed as secondary caries.
3. **Given** a condition of type pulpitis, **When** the clinician chooses *irreversible*, **Then** the tooth panel
   reads "Irreversible pulpitis" in the interface language.
4. **Given** conditions recorded before this feature, **When** the chart loads, **Then** they display unchanged with
   no detail and can be edited to add detail.
5. **Given** a detail that does not fit the type (an ICDAS code on an abscess), **When** it is saved, **Then** it is
   refused with a field message.

---

### User Story 6 - Restorations, prosthetics and endodontics are recorded precisely (Priority: P1)

Procedures and existing work carry a material chosen from a list that depends on the work: fillings (amalgam,
composite, glass ionomer, temporary), indirect restorations (lithium disilicate, gold, composite, zirconia, metal,
metal-ceramic, telescopic, temporary), posts (fibre, metal). Only sensible combinations are offered (an onlay is
not porcelain-fused-to-metal on an implant; a pontic or removable denture sits on a gap; an implant takes crowns,
bridges and implant prostheses). New kinds of work are recorded: removable partial and full dentures, healing
abutments, locator and bar attachments, locator- and bar-retained overdentures, medicated root-canal dressing,
incomplete root filling, apicoectomy. Failed work is recorded as conditions: crown margin leakage, filling defect
(marginal, fracture, wear) per surface; a filling can note a parapulpal pin. Small states complete the picture: a
tooth prepared for a crown (recorded as work), a closed gap or a fresh extraction socket (on a missing tooth), an
open contact (mesial or distal). The chart warns about contradictions
(a filling or root canal on a missing tooth, a crown replacement where there is no crown) without blocking.

**Why this priority**: work and its failures drive retreatment and, later, billing; free-text material cannot be
reported or drawn.

**Independent Test**: record each new kind and material in a visit, check the chart draws it in both styles,
check a disallowed combination is not offered, and check the contradiction warning.

**Acceptance Scenarios**:

1. **Given** a procedure of kind crown, **When** the material list opens, **Then** only crown materials are offered,
   and the chosen one is drawn and named.
2. **Given** a missing tooth between two abutments, **When** the clinician records a removable partial denture over
   several gaps, **Then** each covered tooth shows the denture and the summary counts one denture.
3. **Given** a root canal started and not finished, **When** *medicated dressing* is recorded, **Then** the tooth
   shows a root canal in progress, and a later *root filling* replaces it.
4. **Given** a crown, **When** *crown margin leakage* is recorded, **Then** it is drawn at the crown margin and listed
   as a failed restoration.
5. **Given** procedures saved before this feature with a free-text material, **When** they load, **Then** the text is
   shown as recorded and the drawing is unchanged.
6. **Given** a root canal procedure on a tooth marked missing, **When** it is saved, **Then** a warning explains the
   contradiction and the save still succeeds.

---

### User Story 7 - Implants, mobility and orthodontics on the chart (Priority: P2)

On an implant the clinician records its health: healthy, mucositis, peri-implantitis mild, moderate or severe; the
Advanced style draws bone loss around the fixture accordingly. Tooth mobility (0–3) can be recorded on the chart at
any visit, not only in a perio exam; the chart shows the latest value from either. Orthodontic markers are recorded
per tooth: bracket or band, drift (mesial, distal), extrusion or intrusion, rotation. Findings with no teeth (for
example, temporomandibular disorder or a salivary gland condition) can carry a side: left, right, both or not
specified.

**Why this priority**: implants are common and their disease cannot be recorded today; the rest are smaller gaps.

**Independent Test**: record peri-implantitis on an implant, mobility 2 on a tooth outside a perio exam, a bracket
and a rotation on two teeth, and a left-sided finding; check each is drawn and listed.

**Acceptance Scenarios**:

1. **Given** an implant, **When** peri-implantitis moderate is recorded, **Then** the Advanced style shows bone loss
   to the matching level and the panel names it.
2. **Given** a perio exam (completed) that recorded mobility 1 and a later chart entry of mobility 2, **When** the
   chart loads, **Then** it shows 2 with its date and source.
3. **Given** orthodontic markers, **When** the user hides them with the chart's layer switch, **Then** they are not
   drawn but still listed in the tooth history.
4. **Given** a finding without teeth, **When** a side is chosen, **Then** it is shown with the finding everywhere it
   appears.

---

### User Story 8 - The chart is faster to use and explains itself (Priority: P2)

The chart can be driven from the keyboard (arrow keys move between teeth in the chart's reading order, Enter
selects, Escape clears the selection) and by touch on a tablet (tap opens a small menu for the tooth, long press
opens more actions, pinch zooms between half and three times size, a switch shows upper, lower or both arches).
Quick filters select teeth by status (implants, missing, primary, permanent) and by group (upper or lower front six,
molars). Wisdom teeth can be hidden (a wisdom tooth with any record is always shown). One-click presets set
primary or mixed dentition, an edentulous upper or lower jaw (after confirmation), or plan a common prosthetic span
(for example, a bridge from 13 to 23). A written summary describes the mouth by jaw, quadrant or sextant. The chart
suggests coded diagnoses from what is drawn (for example, dentine caries → the matching caries code) which the
clinician accepts into the visit's findings or dismisses. A *Planned changes* list shows, tooth by tooth, what
open plans will change. The Advanced style can show healthy pulp and a bone and gum line.

**Why this priority**: it speeds charting and ties the chart to the findings; none of it is needed to record data.

**Independent Test**: chart a mouth with the keyboard only, then with touch, use each filter and preset, accept one
suggestion into the visit's findings and dismiss another, and read the summary in both languages.

**Acceptance Scenarios**:

1. **Given** the chart has focus, **When** the user presses the right arrow, **Then** the next tooth in reading order
   is focused, mirrored correctly in Arabic.
2. **Given** a tooth with dentine caries recorded in an open visit, **When** the Findings step opens, **Then** a
   suggestion with the matching code and the tooth is offered, and accepting it creates the finding.
3. **Given** a suggestion that was dismissed, **When** the visit reloads, **Then** it is not offered again for this
   visit.
4. **Given** the edentulous-upper preset, **When** the user confirms, **Then** every upper tooth without an implant
   is set to missing in one audited change, and teeth with work are listed for review first.
5. **Given** wisdom teeth hidden and tooth 32 with a condition, **When** the chart loads, **Then** tooth 32 is shown.

---

### User Story 9 - Periodontal exams record the full set of indices (Priority: P2)

From an *Indices* menu the examiner chooses which rows to record: plaque per site (O'Leary, yes/no) with the
plaque percentage; plaque index and gingival index 0–3 per surface (Silness–Löe, Löe–Silness); modified plaque and
bleeding indices 0–3 on implants (Mombelli); the recession set — recession (read from the gingival margin already
recorded, never typed twice), keratinised tissue width, gingival phenotype (thin, medium, thick), Miller class I–IV,
Cairo recession type (worked out from the readings), CEJ visible yes/no, step defect yes/no. Each tooth may carry a short note. An implant's perio status is recorded
(healthy, mucositis, peri-implantitis, treated). Each exam has a type: initial, re-evaluation, maintenance or a
custom label. The summary adds plaque %, mean plaque and gingival index, and the number of recession sites.

**Why this priority**: plaque and gingival indices are standard in follow-up care and were left out of 019.

**Independent Test**: create an exam with every index shown, enter values for a few teeth, check the summary values
against a worked example, then hide the rows and check the values stay stored.

**Acceptance Scenarios**:

1. **Given** plaque recorded on 30 of 120 measured sites, **When** the summary updates, **Then** plaque reads 25%.
2. **Given** recession, keratinised width and the interdental attachment loss for a tooth, **When** they are saved,
   **Then** the Cairo type is shown and is not typed by the user.
3. **Given** an exam type of *re-evaluation*, **When** the exam list and timeline show it, **Then** the type is named.
4. **Given** an index row hidden after values were entered, **When** the exam is completed, **Then** the values are
   kept and shown in the exam's report.

---

### User Story 10 - Periodontal entry fits the way each clinic probes (Priority: P2)

Each user chooses a probing order: the current order (default), the University of Bern standard, a right-to-left
order for both jaws, or a custom order of the eight segments with a direction for each. Entry can be by site pairs (margin then
depth at each site) or in passes (all depths, then all margins). Clicking a row label fills that row for the
tooth's side; a modifier clears it; dragging paints several sites. A new exam can copy chosen layers (skipped teeth
and implants, mobility, furcation, depths, margins, bleeding, plaque) from the last completed exam while the layer is
still empty. A quick recall view shows the arch coloured by deepest pocket and bleeding per surface. Highlight
switches mark plaque, bleeding, 5 mm or ≥ 6 mm sites. Where the browser supports speech, the examiner can dictate
values and commands (numbers, *bleeding*, *pus*, *plaque*, *skip*, *next tooth*, *tooth 17 disto-buccal*, *stop*).

**Why this priority**: entry speed decides whether clinicians use the chart; voice frees the examiner's hands.

**Independent Test**: set a custom order and pairwise mode, enter a quadrant, fill a bleeding row with one click,
copy depths from the previous exam into a new one, and dictate five values.

**Acceptance Scenarios**:

1. **Given** a custom order, **When** the examiner types a value, **Then** the cursor moves to the next site in that
   order, and the order is remembered for that user on any device.
2. **Given** a draft exam with no depths, **When** the examiner copies depths from the last completed exam, **Then**
   all depths are filled, marked as copied until changed, and the copy can be undone in the same session.
3. **Given** a draft with depths already typed, **When** the examiner tries to copy depths, **Then** the depths
   layer is not offered.
4. **Given** a browser without speech support, **When** the exam opens, **Then** the dictation control is not shown
   and nothing else changes.
5. **Given** dictation on, **When** the examiner says "tooth 17 disto-buccal", **Then** the cursor jumps there.
6. **Given** the Owner has not enabled dictation for the organisation, **When** any user opens an exam, **Then** no
   dictation control is shown, and the user's own setting cannot turn it on.

---

### User Story 11 - Staging, grading, recall interval and a stability report (Priority: P2)

When an exam is completed the system suggests a periodontal diagnosis per the 2018 classification: periodontal
health, gingivitis or periodontitis; for periodontitis the stage (I–IV, from interdental attachment loss, bone loss,
teeth lost to periodontitis and complexity), the extent (localised, generalised, molar-incisor pattern) and the
grade (A, B, C, from bone loss divided by age and modified by smoking and diabetes). The clinician enters the risk
factors (smoking and cigarettes per day, diabetes and last HbA1c, teeth lost to periodontitis), sees each
suggested value with the reason, confirms or overrides it, and may add the confirmed diagnosis to the visit's
findings with its code. The system also suggests a recall interval (3, 4, 6, 9 or 12 months) from the share of
sites with deep pockets, bleeding and the risk factors (Ramseier 2019); the clinician picks one, and the next recall
date shows on the hub and in the receptionist's follow-up list. A patient-friendly stability report (plaque,
bleeding, deep pockets, furcations against targets) can be printed in either language.

**Why this priority**: the owner chose it explicitly; it turns measurements into a diagnosis and a recall plan.

**Independent Test**: complete exams built from reference cases with known stage, grade and interval, check every
suggestion and its reason, override one, add the diagnosis to findings, and see the recall date reach the follow-up
list.

**Acceptance Scenarios**:

1. **Given** a reference case of stage III grade B generalised, **When** the exam is completed with its risk
   factors, **Then** those values are suggested, each with the measurement behind it.
2. **Given** a suggestion, **When** the clinician overrides the stage, **Then** a reason is required and both the
   suggested and the confirmed values are kept.
3. **Given** a confirmed diagnosis, **When** *Add to findings* is chosen in a visit, **Then** a confirmed finding
   with the matching catalogue code is added to that visit.
4. **Given** a chosen recall interval of 4 months, **When** the follow-up list loads, **Then** the patient appears
   with the due date and *Book*.
5. **Given** an exam without bone-loss data, **When** the grade is suggested, **Then** it starts at B (as the
   classification does), is raised only by the risk factors, and the reason names the missing input.

---

### User Story 12 - The perio graph, comparison and history tell the story over time (Priority: P2)

The graph fills the pocket between the gum line and the attachment level, draws implants, and can be mirrored. An
occlusal overview shows plaque, bleeding and missing teeth per surface. Two exams can be overlaid in two colours.
The comparison colours each site improved, stable or worse, counts *closed pockets* (now ≤ 4 mm without bleeding
where there was a deeper or bleeding pocket) and ranks the sites that most need treatment. A history view has one
column per exam (bleeding %, sites at 4, 5 and ≥ 6 mm, plaque %, mean depth and attachment, stage and grade), a
heatmap of every site across exams, marks for sites that bled in 2, 3 or 4 exams in a row, a time-lapse that plays
the exams in order, and whether each recall was early, on time or late against the chosen interval.

**Why this priority**: it shows patients and clinicians whether treatment works.

**Independent Test**: with three completed exams, overlay two, read the closed-pocket count against a worked
example, play the time-lapse, and check the recall timeliness marks.

**Acceptance Scenarios**:

1. **Given** a site that went from 6 mm with bleeding to 4 mm without, **When** two exams are compared, **Then** it is
   counted as a closed pocket and coloured improved.
2. **Given** a site bleeding in three exams in a row, **When** the history opens, **Then** it carries the
   three-in-a-row mark.
3. **Given** a recall interval of 6 months and the next exam 8 months later, **When** the history shows it, **Then**
   it is marked late (outside ± 30 days).

---

### User Story 13 - Charts, perio exams and visits can be printed and saved (Priority: P3)

The user prints or saves as PDF: the dental chart report (patient header, the chart in the user's style, conditions,
existing and planned work, findings), the perio exam report (graph, readings, summary, staging, recall, optional
comparison) and the visit summary (complaint, intake, findings, procedures, plan, follow-up). Reports follow the
interface language and direction, with the chart itself always drawn with the patient's right on the viewer's
left. The chart and the perio graph can be downloaded as images (PNG, SVG). A report can be filed as a patient
document in one step.

**Why this priority**: clinics hand reports to patients and referrers; it adds no new clinical data.

**Independent Test**: produce each report in English and Arabic, file one as a document, and download both images.

**Acceptance Scenarios**:

1. **Given** a completed perio exam, **When** *Print* is chosen, **Then** the PDF contains the graph, all readings,
   the summary, the confirmed staging and the recall, in the interface language.
2. **Given** a report, **When** *Save to documents* is chosen, **Then** a document of category *report* is added to
   the patient, linked to the visit if there is one.
3. **Given** a user who cannot read a section (for example plans), **When** they print the chart report, **Then**
   that section is left out.

---

### User Story 14 - Clinical data can be exchanged with other systems (Priority: P3)

An authorised user exports a patient's chart and perio exams as HL7 FHIR R4 (teeth coded in Universal and ISO 3950
notation, the perio readings as LOINC observations), a single exam as a data file, and lists as CSV or Excel, with an *anonymise* option that
removes name, number, contact details and notes and reduces the birth date to the year. A perio chart can be shown
as a QR code holding only anonymised values, to share with another clinician. An administrator can import FHIR
dental and perio data for a patient: the system shows what it read, and only items the user accepts are created,
marked as imported; nothing existing is overwritten.

**Why this priority**: exchange matters for referrals and research but not for daily care.

**Independent Test**: export a patient as FHIR and validate the file, export an anonymised spreadsheet and confirm
no identifiers remain, import the FHIR file into a second patient and accept part of it.

**Acceptance Scenarios**:

1. **Given** an anonymised export, **When** it is opened, **Then** no name, patient number, phone, email, address,
   note text or full birth date appears.
2. **Given** an import preview, **When** the user accepts three items, **Then** exactly three records are created,
   each marked as imported with the importer's name and date.
3. **Given** a user without the export permission, **When** they open a patient, **Then** no export action is
   offered and the request is refused.
4. **Given** a doctor exporting their own patient, **When** the export dialog opens, **Then** *anonymise* is on and
   cannot be turned off, and a request for an identified export is refused.

---

### User Story 15 - Research analytics for periodontal care (Priority: P3)

For a completed exam the user sees a 3D model of the periodontium with the estimated attachment surface lost and
the inflamed surface (bleeding sites) in cm² and as a percentage, and can download the model (glTF). For two exams
of the same patient by different examiners within seven days, a calibration view shows agreement per measure
(intraclass correlation), a Bland–Altman plot, the ten largest differences and a breakdown by jaw and tooth type.
Before/after views chart pocket depths of two exams with the correlation and a chi-square test of depth versus
bleeding change. Microbiology results are recorded per sample (date, sites, laboratory, a panel of 12 species as
×10ⁿ counts) and shown as a radar chart and as before/after.

**Why this priority**: specialist and teaching use; it relies on everything above.

**Independent Test**: build the 3D model for a reference exam and compare the areas with the worked example; run a
calibration on two exams with known differences; record two microbiology samples and compare them.

**Acceptance Scenarios**:

1. **Given** a reference exam, **When** the 3D view opens, **Then** the total and inflamed areas match the worked
   example within 1%.
2. **Given** two exams by the same examiner, **When** calibration is opened, **Then** it explains that two different
   examiners are needed.
3. **Given** a microbiology sample, **When** a count is entered, **Then** it accepts 0 or 10¹–10⁹ steps and shows the
   value in scientific notation in both languages.

---

### User Story 16 - The clinic dashboard is the home page (Priority: P1)

After sign-in, a doctor lands on the dashboard. The top row has three parts side by side: *My card* (photo, name,
employee number, room, specialty, and a *My income* button once billing exists — more reports can be added later),
*Today's statistics* (booked, waiting, in the chair, done, no-shows, new consultations and follow-ups) and a patient
search box. Under them is the **waiting list** — the Today board of US3 — whose title is itself a button that
refreshes the list (useful when the connection was lost), with the time of the last refresh. Each row is coloured by
its visit category: new consultation, follow-up or emergency. A receptionist or an owner sees the same page with
their own user card and the figures and waiting list of the whole branch.

**Why this priority**: it is the owner's first screen and the place every visit starts.

**Independent Test**: sign in as a doctor with patients booked today; check the three cards, refresh the waiting list
from its title, and check the colours of a new and a follow-up patient; sign in as a receptionist and see the branch.

**Acceptance Scenarios**:

1. **Given** a doctor with an employee number, a room and a photo, **When** they sign in, **Then** *My card* shows
   them, and *Today's statistics* counts only their own patients.
2. **Given** the waiting list, **When** the user activates its title, **Then** the list reloads at once and the
   refresh time updates; a failed refresh says so and keeps the last list.
3. **Given** a patient whose visit is a follow-up and one whose visit is a new consultation, **When** the list shows
   them, **Then** they have different background colours with a legend, readable without colour (a label too).
4. **Given** billing is not built yet, **When** the dashboard shows *My card*, **Then** no *My income* button is shown.
5. **Given** a user without appointment access (for example an accountant), **When** they sign in, **Then** they see
   the existing dashboard.

---

### User Story 17 - A control bar that is always there (Priority: P1)

A bar stays at the top of every page, including inside a visit: the organisation's logo, the patient search, a
notifications bell, a waiting-list button, a main-menu button (collapses or expands the side menu; on a narrow screen
it opens the menu as a drawer), the time-format and language switches, and the user button (profile, sign out, sign
out of all devices). The bell lists alerts worked out from today's data: patients waiting for me, recalls due,
follow-ups due, insurance cards expiring within 30 days. The waiting-list button opens the waiting list in a side
panel from any page, so a doctor in a visit can see who is next.

**Why this priority**: the owner wants these controls reachable everywhere without leaving the visit.

**Independent Test**: open a visit and use each control without leaving it; collapse the menu and reload (it stays
collapsed); upload a logo and see it in the bar.

**Acceptance Scenarios**:

1. **Given** an open visit, **When** the doctor opens the waiting-list panel, **Then** today's list appears over the
   visit and closing it returns to the same place in the visit.
2. **Given** the side menu collapsed, **When** the user reloads or signs in on another device, **Then** it is still
   collapsed (a per-user preference).
3. **Given** an insurance card expiring in 10 days for a patient booked this week, **When** the receptionist opens the
   bell, **Then** an alert links to that patient's coverage.
4. **Given** the Owner uploads a logo (JPEG or PNG, at most 2 MB), **When** any user loads a page, **Then** the logo
   is shown in the bar; without a logo, the organisation's name is shown.

---

### User Story 18 - Know the patient before opening the visit (Priority: P1)

Selecting a patient on the waiting list (or in a search result) opens a pre-visit panel without starting a visit. It
shows three cards side by side: the **patient card** (photo, name, file number, nationality, national ID, gender, age,
date of birth, mobile, debt once billing exists, and actions: open file, start or open the visit, edit), the
**visit-and-file box** (US19 and US20 data) and the **treating doctor's card** (photo, name, specialty, room). The
same patient card fields appear in the hub's pinned header. Patients can now have a photo and a nationality; users
can have an employee number, a default room and an uploaded photo.

**Why this priority**: the doctor and the desk see who the patient is and how the visit will be billed before it
starts.

**Independent Test**: add a photo and a nationality to a patient, an employee number, room and photo to a doctor; open
the patient from the waiting list and check all three cards; start the visit from the panel.

**Acceptance Scenarios**:

1. **Given** a checked-in patient, **When** the doctor selects them on the waiting list, **Then** the pre-visit panel
   shows the three cards and *Start visit*, and no visit exists until it is pressed.
2. **Given** a patient without a photo, **When** a card shows them, **Then** their initials are shown.
3. **Given** a photo that is not JPEG or PNG, or larger than 2 MB, **When** it is uploaded, **Then** it is refused
   with the reason.
4. **Given** a receptionist, **When** they open the panel, **Then** they see the patient card and the visit-and-file
   box, and *Start visit* is not offered.

---

### User Story 19 - File type and insurance coverage (Priority: P1)

The front desk records how the patient's file is paid: **cash**, **discount** (with a discount percentage) or
**insurance**. For insurance it records the company (chosen from the clinic's list of insurance companies), the
class, the policy number and name, the member (card) number, the card's expiry date, the co-pay percentage and the
medication co-pay percentage. A patient has one current coverage; a change keeps the old one as history. An expired
card is shown in red on every card and the desk is asked to update it. *Insurance details* opens the full record and
its history. Administrators keep the list of insurance companies in English and Arabic.

**Why this priority**: the owner wants it visible before the visit; billing (022) will use it to split the bill.

**Independent Test**: add two insurance companies, give a patient an insurance coverage expiring yesterday, see the
red expiry on the pre-visit box and in the bell, change it to cash, and see the history.

**Acceptance Scenarios**:

1. **Given** a patient with insurance, **When** the pre-visit box shows them, **Then** it lists file type, company,
   class, policy, card expiry, co-pay % and medication co-pay %.
2. **Given** a co-pay of 120 %, **When** it is saved, **Then** it is refused (0–100).
3. **Given** a coverage change, **When** *Insurance details* opens, **Then** both the current and the previous
   coverage are listed with dates and who recorded them.
4. **Given** a deactivated insurance company, **When** a new coverage is recorded, **Then** it is not offered, while
   existing coverages keep showing its name.

---

### User Story 20 - New consultation or follow-up (Priority: P1)

The clinic sets a follow-up window (default 14 days). A visit is a **follow-up** when the patient had a completed new
consultation with the same doctor within the window and the doctor did not close that case; otherwise it is a **new
consultation**. The category colours the waiting list, pre-fills the appointment type when booking, shows in the
pre-visit box with the number of follow-ups since the last consultation and the follow-up date, and is fixed on the
visit when it starts (for billing). In a visit the doctor can mark **Treatment finished**, closing the case so the
next visit is a new consultation.

**Why this priority**: it decides how a visit is charged and keeps follow-ups from staying open forever.

**Independent Test**: complete a new consultation, book the same patient with the same doctor after 5 days and after
20 days, check each category; close the case and book again within the window.

**Acceptance Scenarios**:

1. **Given** a new consultation completed 5 days ago with doctor A and a 14-day window, **When** the patient is booked
   with doctor A, **Then** the visit is a follow-up and the box says "1st follow-up since the consultation of {date}".
2. **Given** the same patient booked with doctor B, **When** the category is worked out, **Then** it is a new
   consultation.
3. **Given** day 15 after the consultation, **When** the category is worked out, **Then** it is a new consultation.
4. **Given** the doctor marked *Treatment finished* on the last visit, **When** the patient is booked within the
   window, **Then** it is a new consultation.
5. **Given** a visit started as a follow-up, **When** the window setting changes later, **Then** that visit keeps its
   category.

---

### User Story 21 - Find any patient by any detail (Priority: P2)

One search box finds a patient by name (English or Arabic, including the middle name), file number, any phone
(primary, secondary, WhatsApp, written in any format), national ID, email or exact date of birth. *More filters* adds
nationality, gender, age range, tags, city, referral source, status, file type and insurance company, and last-visit
date range. Each result shows the patient card's main fields (photo, name, file number, national ID, mobile, age).

**Why this priority**: it speeds every desk task but the existing header search already covers the common cases.

**Independent Test**: find one patient by each identifier, then narrow a list with three filters at once.

**Acceptance Scenarios**:

1. **Given** a patient whose WhatsApp number is +966 5x… and who typed it without the country code, **When** the desk
   searches the local form, **Then** the patient is found.
2. **Given** filters *insurance company X* and *last visit in the past 6 months*, **When** applied, **Then** only
   matching patients are listed, paged.
3. **Given** a search by national ID in the advanced search, **When** submitted, **Then** the patient is found (today
   only the header search matches it).

---

### Edge Cases

**Hub and tooth history**
- A patient with hundreds of timeline items: sections and the timeline page through results; the header and
  overview still appear together quickly (SC-002).
- A link to a tab the user may not see (for example the *Periodontal* tab for a receptionist) lands on *Overview*
  without an error. Older links with a `#section` anchor (for example `#perio`) open the matching tab.
- A tooth with both a deciduous and a permanent record (mixed dentition): the history shows both, labelled.
- A merged or archived document, a cancelled procedure, a cancelled plan: shown in the history as such, not hidden.
- Two browser tabs on the same patient: changes in one appear in the other on the next load; nothing is cached
  across users.

**Cycle**
- A patient checked in for two appointments on one day: two cards; each visit links to its own appointment.
- A visit cancelled when its appointment was already completed (a reopened visit): the appointment returns to
  *Checked in* only if it is not completed; otherwise it stays completed and the reason is logged.
- A doctor's walk-in visit outside working hours or with no free time: the appointment is created anyway as a
  walk-in (it records what happened); conflicts are shown, not refused.
- Rebooking a no-show when the provider no longer works at the branch: the dialog opens with the provider empty.
- The board on a holiday: it shows *Closed* and any appointments that exist.
- Waiting time across midnight or a day change while the board is open: the board moves to the new day only when
  the user changes the date.

**Chart depth**
- ICDAS or radiographic depth on a surface that does not exist for that tooth (incisal on a molar): refused.
- A material that is not allowed for the kind: refused with the allowed list.
- A removable denture over teeth that are not missing: warned; the denture is still recorded on the gaps only.
- A peri-implant status on a natural tooth: refused.
- Mobility on a missing tooth: refused; on an implant: allowed (0 or 1 expected, higher warned).
- A preset that would overwrite existing work or conditions: lists the affected teeth and needs confirmation;
  nothing is deleted, statuses change with an audit entry.
- A chart-derived suggestion whose catalogue code was deactivated: not offered.
- Hiding wisdom teeth on a chart where a wisdom tooth is selected: the selection is kept and the tooth stays shown.
- Touch and mouse on the same device: either works; long press never also triggers a tap.

**Perio depth**
- An index row turned on halfway through an exam: earlier teeth simply have no values; summaries count only
  measured sites and say how many.
- Plaque % with no plaque recorded at all: shown as *Not recorded*, not 0%.
- Copying from a previous exam that skipped a tooth now present: that tooth is left empty.
- A custom probing order that leaves out a segment: refused; every segment must appear once.
- Staging with fewer than two non-adjacent teeth showing interdental loss: no periodontitis stage is suggested; the
  reason is shown.
- Grade without bone-loss data or the patient's age: it starts at B and only risk factors raise it; the reason says so.
- Recall interval when risk factors are unknown: suggested from the measurements only, with a note.
- Voice dictation hearing a value out of range: refused and spoken back as an error tone; the cursor does not move.
- Dictation in Arabic when the browser's speech service does not support Arabic: English commands only, stated in
  the control's help.

**Print, exchange, research**
- A report for a patient whose name exists only in Arabic or only in English: the other script's field is left out,
  never shown blank.
- A FHIR file for a different patient (identifiers do not match) on import: a warning; the user must confirm.
- A FHIR file with codes the system does not know: those items are listed as *not imported* with the reason.
- An anonymised export requested by a user who may see only their own patients: only their patients are included.
- Calibration exams more than seven days apart: allowed with a warning that disease may have changed.
- A 3D model for an exam with implants: implants are modelled with their own surface estimate and listed apart.

**Clinic workspace**
- A doctor without an employee number, room or photo: *My card* leaves the field out (initials for the photo).
- A refresh of the waiting list while offline: the list stays as it was, marked with the time of the last good
  refresh and an error.
- The follow-up window's last day: a visit on day N is still a follow-up; on day N + 1 it is a new consultation
  (days counted in the clinic's time zone).
- A reopened visit that was the new consultation: follow-ups already started keep their fixed category.
- A visit cancelled after starting: it is not counted as a follow-up and does not start a window.
- A coverage changed while a visit is open: the visit keeps showing the coverage it started with (billing uses the
  coverage at invoicing time — 022 decides).
- An insurance card that expires during the window: the pre-visit box shows it expired from the expiry day on.
- Two doctors seeing the patient on the same day: each visit's category is worked out for its own doctor.
- An inactive or deceased patient in search: shown only when the status filter includes them.
- A logo or photo upload over 2 MB or not JPEG/PNG: refused with the reason; the previous image stays.

## Requirements *(mandatory)*

### Functional Requirements

#### Part C — Patient hub

- **FR-001**: The patient page MUST show a header pinned at the top while scrolling, with the photo (initials when
  none), name (English and Arabic when present), patient number, nationality, national ID, age in years (full age
  and date of birth on hover or focus), gender, phone, file type (US19), status when not
  active, allergy / chronic condition / medication alert chips, a no-show flag when set, the next appointment and,
  for users who may read perio, the periodontal status (last completed exam date, bleeding %, confirmed stage and
  grade, recall due date).
- **FR-002**: The patient page MUST offer the sections *Overview*, *Visits*, *Appointments*, *Chart*, *Periodontal*,
  *Plans*, *Documents* and *Timeline* as tabs under the pinned header, showing one tab at a time (*Overview* by
  default), each reachable in one click, each with its own link that opens the page on that tab, with the browser's
  back button returning to the previous tab. A tab's data MUST NOT be requested until the tab is first opened.
- **FR-003**: A section, header item or snapshot item MUST be shown only when the user's role may read its data
  (§20); a link to a hidden section MUST land on *Overview*.
- **FR-004**: *Overview* MUST show a clinical snapshot: active tooth conditions counted by type, findings still
  suspected or provisional, chronic conditions, the latest intake (020), active plans with completed / total items,
  the last periodontal summary with its change from the exam before, the last three visits, upcoming appointments
  and the five most recent documents. Every item MUST open its source.
- **FR-005**: The header and *Overview* MUST appear together, without waiting for the other sections; other sections
  load when first opened.
- **FR-006**: *Visits* MUST list the patient's visits with date, provider, status, complaint and the counts of
  findings and procedures, newest first, filterable by status and provider, paged, each row opening the visit.
- **FR-007**: *Appointments* MUST list upcoming and past appointments with status, provider, service and room;
  each row opens the appointment dialog where the user's actions are offered.
- **FR-008**: *Timeline* MUST be part of the page (not a separate window), filterable by type, paged with *Load more*
  instead of a fixed limit, and every item — appointments included — MUST open its source.
- **FR-009**: The quick actions MUST stay in the header area (book appointment, start or open today's visit, walk-in,
  upload document, new plan, new perio exam, edit patient) and each MUST be shown only to roles that may perform it.
- **FR-010**: Billing items (balance, record payment, create invoice) MUST NOT be shown until billing (022) exists;
  the header MUST keep a place for the balance.
- **FR-011**: For an inactive or deceased patient the header MUST show the status and the page MUST NOT offer actions
  that the system refuses for such patients.

#### Part C — Per-tooth history

- **FR-012**: From any tooth on the chart, the perio grid, the visit or the hub, the user MUST be able to open that
  tooth's history: status changes, conditions with their status changes, procedures, findings naming the tooth,
  planned items, per-exam perio readings (deepest pocket, bleeding sites, mobility, furcation, recession) and
  documents tagged with the tooth, newest first.
- **FR-013**: Each history entry MUST show its date, kind, a description using the user's tooth notation and a link
  to the visit, plan, exam or document it came from.
- **FR-014**: The history MUST be filterable by kind and MUST leave out kinds the user may not read.
- **FR-015**: Between consecutive perio exams the history MUST mark each tooth's deepest pocket and bleeding change as
  improved, stable or worse (a change of 2 mm or more in depth, or bleeding appearing or disappearing).

#### Part D — Appointment and visit cycle

- **FR-016**: An appointment that has a visit MUST show it (number, status, *Open visit*) wherever the appointment is
  shown, and a visit MUST show its appointment's number as a link.
- **FR-017**: The system MUST provide a *Today* board for a chosen date and branch with each appointment as a card
  grouped *Not arrived* (scheduled, confirmed), *Waiting* (checked in, time since check-in), *In chair* (visit in
  progress, time since start), *Done* (completed) and *No-show / cancelled* (folded), by provider. The board MUST be
  the waiting list of the clinic dashboard (FR-103), which is the home page after sign-in for every user who may
  read appointments, and MUST also be offered as a *Today* view on the Appointments page; users without appointment
  access keep the existing dashboard.
- **FR-018**: Board cards MUST offer the actions the user may perform: check in, record intake (020), start or open
  the visit (providers), mark no-show, open the patient, book follow-up. The board MUST refresh by itself at least
  once a minute and after the user's own actions.
- **FR-019**: A doctor with own-scope access MUST see their own appointments on the board, and the whole branch only
  if their role allows reading all appointments.
- **FR-020**: When a visit is cancelled and its appointment is *In progress*, the appointment MUST return to
  *Checked in*; this transition MUST be recorded in the audit log with the visit as the cause.
- **FR-021**: An appointment whose visit is in progress MUST NOT be completed through the appointment's own
  *Complete* action; the refusal MUST name the visit and link to it. An in-progress appointment without a visit MUST
  stay completable as today.
- **FR-022**: When a provider starts a visit without an appointment (walk-in), the system MUST create, in the same
  change, an appointment for that provider, patient and branch at the current time with source *walk-in*, type
  *emergency* or *new* as chosen, moved through *Checked in* to *In progress* and linked to the visit; time
  conflicts MUST be shown as a warning, not refused.
- **FR-023**: *Rebook* on a no-show or cancelled appointment whose time has passed MUST open the booking dialog
  pre-filled with patient, provider, service, duration and type at the next available time; the new appointment
  MUST be linked to the old one. Rebooking a future cancelled appointment at its own time MUST keep working as today.
- **FR-024**: *Visits* (the list page) MUST accept a patient filter, and every link from a patient to their visits
  MUST apply it.
- **FR-025**: The MVP spec's §8 transition table and §18 MUST be amended to show the *In progress → Checked in*
  transition (cause: visit cancelled) and the open-visit rule.

#### Part D — Visit page and clinical pages

- **FR-026**: The visit page MUST pin a patient strip under the step bar with the patient's name (link to the hub),
  age, gender, alerts, the intake values (020) and the appointment number (link), and the read-only notice of a
  completed or cancelled visit.
- **FR-027**: The *Chart* step MUST show a periodontal card listing the perio exams linked to the visit and the
  patient's last completed exam with its summary and status, with *New exam* and *Open*, for users who may read
  perio.
- **FR-028**: The visit summary MUST list a *Periodontal* row (exams linked to the visit) and a *Documents* row
  (documents linked to the visit) that say *None* when empty, with no warning, never blocking completion.
- **FR-029**: The follow-up date and notes MUST stay editable and *Book follow-up* MUST stay available after a visit
  is completed, for users who may update the visit or book appointments respectively; booking MUST carry the
  follow-up notes into the appointment's notes.
- **FR-030**: After *Complete visit* the page MUST show a *Next steps* panel offering *Book follow-up* (when a
  follow-up is needed and not booked), *Back to Today*, *Print visit summary* and, once billing exists, *Create
  invoice*.
- **FR-031**: The perio exam page, the perio compare page and the treatment plan page MUST show the same patient strip
  (name linking to the hub, age, gender, alerts).
- **FR-032**: Every *Back to patient* link MUST land on the hub section the user came from (for example
  *Periodontal* from a perio exam).

#### Part A — Dental chart: diagnostic detail

- **FR-033**: A tooth condition MUST be able to carry a detail value chosen from a list that depends on its type:
  pulpitis → reversible / irreversible (pulp necrosis stays its own type; a normal pulp is not a condition);
  periapical lesion → symptomatic apical periodontitis / asymptomatic apical periodontitis / condensing
  osteitis and lesion type granuloma / cyst / abscess; abscess → acute apical / chronic apical; resorption →
  internal / external cervical; discoloration → tetracycline / fluorosis / non-vital / extrinsic / other; root
  caries → active / arrested / active cavitated.
- **FR-034**: A caries condition MUST be able to carry, per surface, an ICDAS code 0–6 and an optional radiographic
  depth E1 / E2 / D1 / D2 / D3, and flags *secondary* and *under crown*; a value MUST be refused on a surface the
  tooth does not have or that the condition does not cover.
- **FR-035**: Both chart styles MUST draw the detail distinctly (caries depth by fill strength, secondary caries at the
  restoration edge, under-crown caries at the crown margin, lesion type at the apex) and the tooth panel, tooltip and
  history MUST name it in the interface language.
- **FR-036**: Conditions recorded before this feature MUST keep displaying as before, with no detail, and MUST be
  editable to add detail.
- **FR-037**: A detail value that does not belong to the condition's type MUST be refused with a field message.

#### Part A — Restorations, prosthetics, endodontics, failed work

- **FR-038**: A procedure and the tooth work it creates MUST be able to carry a material chosen from a list that
  depends on its kind: filling / inlay / onlay → amalgam, composite, glass ionomer, temporary (fillings) or lithium
  disilicate, gold, composite, zirconia, metal, metal-ceramic, temporary (inlay / onlay); crown, veneer, bridge
  units → lithium disilicate, gold, composite, zirconia, metal, metal-ceramic, telescopic, temporary (veneer: no
  metal, metal-ceramic or telescopic, nor gold); post → fibre, metal; removable dentures and overdentures → acrylic,
  metal framework. Free-text material recorded before this feature MUST be kept and shown. (The full list per kind
  is in MVP spec v1.16 §10 *Dental Materials*.)
- **FR-039**: The system MUST offer only allowed combinations: on an implant, crown, bridge units and implant
  prostheses; on a missing tooth, pontic and removable denture; no restoration on a retained root other than
  extraction or a post-and-core plan.
- **FR-040**: The system MUST support the new kinds of work: removable partial denture and removable full denture
  (covering several teeth, recorded once), healing abutment, locator attachment, bar attachment, locator-retained
  overdenture, bar-retained overdenture, medicated root-canal dressing, incomplete root filling and apicoectomy.
- **FR-041**: The system MUST support the new condition types crown margin leakage, filling defect (marginal,
  fracture or wear, per surface) and open contact (on the mesial or distal surface); a filling MUST be able to note a
  parapulpal pin; crown preparation MUST be recordable as work (drawn as a prepared stump until a crown is recorded
  on the tooth); a missing tooth MUST be able to carry *closed gap* or *fresh extraction socket*.
- **FR-042**: Both chart styles MUST draw each new kind, condition and state, with a legend entry, and the whole-mouth
  summary MUST count them.
- **FR-043**: The system MUST warn, without refusing, when work or a condition contradicts the tooth's state (a
  filling, root canal or caries on a missing tooth; a crown-leakage condition where there is no crown; mobility 3 on
  an implant).
- **FR-044**: A medicated dressing on a tooth MUST be shown as *root canal in progress* until a root filling or an
  incomplete root filling replaces it.

#### Part A — Implants, mobility, orthodontics, laterality

- **FR-045**: An implant tooth MUST be able to carry a peri-implant status: healthy, mucositis, peri-implantitis mild,
  moderate or severe; a natural tooth MUST NOT. The Advanced style MUST draw bone loss around the fixture to match.
- **FR-046**: Tooth mobility 0–3 MUST be recordable on the chart outside a perio exam, with date and who recorded it;
  the chart MUST show the latest value from either the chart or a completed perio exam, with its source.
- **FR-047**: Orthodontic markers MUST be recordable per tooth: bracket, band, drift mesial / distal, extrusion,
  intrusion, rotation; they MUST be drawn on a layer the user can hide and MUST appear in the tooth history.
- **FR-048**: A finding without teeth MUST be able to carry a side: left, right, both or not specified.

#### Part A — Chart productivity and explanation

- **FR-049**: The chart MUST support keyboard navigation (arrow keys between teeth in reading order, mirrored in Arabic
  where the visual order mirrors; Enter or Space to select; Escape to clear) without changing existing shortcuts.
- **FR-050**: The chart MUST support touch: a tap opens a compact tooth menu, a long press opens all tooth actions, a
  pinch zooms between 50% and 300% with a reset, and a switch shows upper, lower or both arches; a long press MUST
  NOT also trigger a tap.
- **FR-051**: The chart MUST offer quick selection filters by status (implants, missing, primary, permanent) and by
  group (upper front six, lower front six, upper molars, lower molars) in addition to today's region filters.
- **FR-052**: Each user MUST be able to hide wisdom teeth; a wisdom tooth with any record or in the current selection
  MUST still be shown.
- **FR-053**: The chart MUST offer presets — primary dentition, mixed dentition, edentulous upper, edentulous lower —
  that list the affected teeth and need confirmation, and prosthetic-span presets (front bridges and full-arch
  restorations, both jaws) that add planned items to a draft plan the user chooses.
- **FR-054**: The chart MUST show a written summary of the mouth grouped by jaw, quadrant or sextant (the user
  chooses), in the interface language.
- **FR-055**: In an open visit the system MUST suggest coded findings derived from the chart's records for teeth
  touched in that visit, using a published rule table that maps conditions and their detail to catalogue codes; the
  clinician MUST be able to accept a suggestion (creating a finding with the code and tooth) or dismiss it for that
  visit. Suggestions MUST NOT be created as findings without the clinician's action.
- **FR-056**: The chart MUST offer a *Planned changes* list showing, per tooth, the existing state and what the open
  plans will change it to.
- **FR-057**: The Advanced style MUST offer layers for healthy pulp and for a bone and gum line, each switchable per
  user.

#### Part B — Periodontal: indices and records

- **FR-058**: A perio exam MUST be able to record, per site, plaque (yes / no) and, per surface, plaque index 0–3
  (Silness–Löe) and gingival index 0–3 (Löe–Silness); on implants, modified plaque index and modified bleeding index
  0–3 (Mombelli).
- **FR-059**: A perio exam MUST be able to record a recession set: per tooth side (buccal, lingual) keratinised tissue
  width in mm, Miller class I–IV, CEJ visible (yes / no) and step defect (yes / no); per tooth the gingival phenotype
  (thin, medium, thick). Recession in mm MUST be read from the recorded gingival margin (recession-positive, 019) and
  never typed twice; the Cairo recession type (RT1–RT3) MUST be derived, not typed.
- **FR-060**: A perio exam MUST be able to record a short note per tooth and, per implant, a perio status (healthy,
  mucositis, peri-implantitis, treated).
- **FR-061**: A perio exam MUST carry a type: initial, re-evaluation, maintenance or custom (with a label), shown in
  the exam list, the timeline, the history and reports.
- **FR-062**: The examiner MUST be able to choose which index rows are shown (an *Indices* menu, remembered per user);
  hiding a row MUST NOT delete its values.
- **FR-063**: The exam summary MUST add plaque % (sites with plaque / sites assessed for plaque), mean plaque index,
  mean gingival index and the count of recession sites, each shown as *Not recorded* when no value exists.

#### Part B — Periodontal: entry

- **FR-064**: Each user MUST be able to choose a probing order: the current order (default), the University of Bern
  standard, a right-to-left order for both jaws, or a custom order listing each of the eight segments once with a direction; the
  choice MUST be remembered per user (§6 rule 9).
- **FR-065**: Each user MUST be able to choose pairwise entry (margin then depth at each site) or pass entry (all depths,
  then all margins).
- **FR-066**: Clicking a yes/no row label MUST fill that row for the tooth's side, a modifier-click MUST clear it, and
  dragging across sites MUST paint them; keyboard equivalents MUST exist.
- **FR-067**: In a draft exam the examiner MUST be able to copy chosen layers (skipped teeth and implants, mobility,
  furcation, depths, margins, bleeding, plaque) from the patient's last completed exam, only for layers that are
  still empty; copied values MUST be marked as copied until changed, and the copy MUST be undoable in the same
  session.
- **FR-068**: A quick recall view MUST show the arch with each surface coloured by its deepest pocket and bleeding.
- **FR-069**: Highlight switches MUST mark plaque, bleeding, 5 mm and ≥ 6 mm sites on the grid and the graph.
- **FR-070**: Where the browser supports speech recognition, the examiner MUST be able to dictate values and the
  commands *bleeding*, *pus*, *plaque*, *skip*, *next tooth*, *tooth NN site*, *undo* and *stop*; out-of-range values
  MUST be refused; when speech is not supported the control MUST NOT be shown. Dictation MUST be available only after
  the Owner has enabled it for the organisation (an organisation setting, off by default, whose screen explains that
  some browsers send audio to their vendor); each user MUST then turn it on for themselves, and the control MUST
  state whether audio leaves the device. Turning the organisation setting off MUST hide dictation for everyone.

#### Part B — Periodontal: diagnosis, recall, stability

- **FR-071**: On completion of an exam the system MUST suggest a periodontal diagnosis per the 2018 classification —
  periodontal health, gingivitis or periodontitis — and for periodontitis the stage I–IV, the extent (localised under
  30% of teeth, generalised, molar-incisor pattern) and the grade A–C, each with the measurement and rule behind it.
- **FR-072**: The clinician MUST be able to record risk factors for the assessment — smoking (none, under 10 a day,
  10 or more a day), diabetes (none, HbA1c under 7.0%, 7.0% or more, with the HbA1c value and its date when known),
  teeth lost to periodontitis — stored on that assessment only (the patient record gains no new fields) and
  pre-filled from the patient's previous assessment.
- **FR-073**: The clinician MUST confirm or override each suggested value; an override MUST require a reason; both the
  suggested and the confirmed values MUST be kept.
- **FR-074**: A confirmed diagnosis MUST be addable to a visit's findings as a confirmed finding with the matching
  catalogue code.
- **FR-075**: The system MUST suggest a recall interval (3, 4, 6, 9 or 12 months) from the share of sites with depths
  ≥ 4, ≥ 5 and ≥ 6 mm, bleeding and the risk factors (Ramseier 2019 table as published by perio-tools; MVP v1.16 §10
  rule P20); the clinician MUST pick the interval and the next recall date (exam date + interval) MUST be stored.
- **FR-076**: The next recall date MUST be shown in the hub header and MUST appear in 020's follow-up list as a recall
  row with *Book*.
- **FR-077**: The system MUST produce a patient stability report (plaque, bleeding, sites ≥ 6 mm and furcation ≥ grade
  2 against fixed targets (plaque < 20%, bleeding < 20%, no site ≥ 6 mm, no furcation ≥ 2) in either
  language.
- **FR-078**: When an input needed for a suggestion is missing, the system MUST name it: a diagnosis or stage needing
  measurements that are missing (too few measured teeth) is not suggested; a grade without bone-loss data or age
  starts at B and is raised only by risk factors.

#### Part B — Periodontal: graph, comparison, history

- **FR-079**: The graph MUST fill the pocket between the gingival margin line and the attachment level line, draw
  implants as implants, and offer a mirrored layout as a per-user setting.
- **FR-080**: An occlusal overview MUST show per surface plaque, bleeding and missing teeth.
- **FR-081**: Two exams MUST be overlaid on the graph in two distinct colours with a legend.
- **FR-082**: The comparison MUST colour each site improved (≥ 2 mm shallower), stable or worse (≥ 2 mm deeper), count
  closed pockets (≤ 4 mm without bleeding where the earlier exam had ≥ 5 mm, or 4 mm with bleeding) and rank the
  sites most needing treatment (≥ 5 mm, then 4 mm with bleeding).
- **FR-083**: A history view MUST show one column per completed exam (date, type, bleeding %, sites at 4, 5 and ≥ 6
  mm, plaque %, mean depth and attachment, confirmed stage and grade), a heatmap of every site across exams, marks for
  sites bleeding in 2, 3 or 4 consecutive exams, a time-lapse that plays exams in order, and each recall marked early,
  on time (± 30 days) or late against the interval chosen at the exam before.

#### Part E — Print and images

- **FR-084**: The system MUST produce PDF reports of the dental chart (header, chart in the user's style, conditions,
  existing and planned work, findings), of a perio exam (graph, readings, summary, staging, recall, optional
  comparison) and of a visit (complaint, intake, findings, procedures, plan, follow-up), each in the interface
  language and direction, with the chart drawing never mirrored.
- **FR-085**: Reports MUST include only sections the user may read.
- **FR-086**: The chart and the perio graph MUST be downloadable as PNG and SVG images.
- **FR-087**: A report MUST be fileable as a patient document of a new category *report* in one step, linked to the
  visit when produced from a visit.

#### Part E — Data exchange

- **FR-088**: An authorised user MUST be able to export a patient's chart and perio exams as HL7 FHIR R4 (teeth coded
  in ADA Universal and ISO 3950 notation including primary teeth, perio readings as LOINC observations of the
  periodontal panel), a single exam as a data file, and patient or exam lists as CSV or Excel.
- **FR-089**: Every export MUST offer *anonymise*, which removes names, patient number, national ID, contact details,
  address, emergency contact and note text and reduces the birth date to the year. Only users with the identified-export permission (Owner, Admin)
  may turn it off; for everyone else it is always on. A cohort (multi-patient) export MUST always be anonymised.
- **FR-090**: A perio chart MUST be showable as a QR code carrying only anonymised readings.
- **FR-091**: An authorised user MUST be able to import FHIR dental and perio data into a patient: the system MUST show
  a preview of what it read, create only the items the user accepts, mark each as imported (by whom, when, from which
  file), never overwrite existing records, and list items it could not import with the reason.
- **FR-092**: Exports and imports MUST be recorded in the audit log (who, what, which patients, anonymised or not).

#### Part E — Research analytics

- **FR-093**: For a completed exam the system MUST estimate the total periodontal attachment surface, the surface lost
  and the inflamed surface (bleeding sites) in cm² and %, from published average root surface areas per tooth type,
  show them on a 3D model and allow downloading the model as glTF.
- **FR-094**: For two exams of the same patient by different examiners, the system MUST show the intraclass
  correlation per measure (depth, margin, attachment level), a Bland–Altman plot, the ten largest differences and a
  breakdown by jaw and tooth type; exams more than seven days apart MUST carry a warning.
- **FR-095**: For two exams the system MUST show before/after depth charts, the correlation of depth change with
  bleeding change and a chi-square test of their association.
- **FR-096**: The system MUST record microbiology samples per patient (date, sites sampled, laboratory, a panel of 12
  species with counts as 0 or 10¹–10⁹), show a sample as a radar chart and compare two samples.

#### General

- **FR-097**: New per-user interface preferences (§6 rule 9) MUST include: probing order, perio entry mode, perio
  index rows shown, perio graph mirroring, hide wisdom teeth, chart layers (pulp, bone and gum line, orthodontic
  markers), chart summary grouping, dictation on/off and, for Part F, side menu collapsed.
- **FR-098**: Permissions (§20) MUST add: export of clinical data with identifiers (Owner, Admin); anonymised export
  of clinical data (Owner, Admin, Doctor — own patients only); cohort export, always anonymised (Owner, Admin);
  import of clinical data (Owner, Admin); research analytics (Owner, Admin, Doctor); microbiology write (Owner,
  Admin, Doctor, Assistant); insurance companies write (Owner, Admin, Accountant; read by every role that reads
  patients); and the organisation's voice-dictation setting, logo and follow-up window (Organization Write). Every other new write MUST use
  the existing chart, perio or visit permission of the data it changes. Existing custom roles MUST NOT gain the new
  permissions on their own.
- **FR-099**: Every new write, every export, every import and every printed report MUST be recorded in the audit log.
- **FR-100**: Every new string MUST exist in English and Arabic, and every new screen MUST mirror correctly in Arabic
  except the tooth chart and the perio grid and graph, which keep the patient's right on the viewer's left.
- **FR-101**: New code lists (condition details, materials, kinds, states, indices, staging values) MUST be fixed
  lists; a value outside its list MUST be refused, and clinic-specific additions MUST NOT be possible through free
  text.
- **FR-102**: Every rule that computes a value (summaries, Cairo type, staging, grading, recall interval, closed
  pockets, areas, ICC, statistics) MUST be checked against worked reference cases kept with the feature.

#### Part F — Clinic dashboard

- **FR-103**: The home page after sign-in for users who may read appointments MUST be the clinic dashboard: a top row
  with the user's card, today's statistics and a patient search box, and the waiting list (FR-017) below.
- **FR-104**: For a provider the card MUST show photo, name, employee number, default room, specialty and, once
  billing (022) exists, a *My income* button; for other users it MUST show photo, name and role.
- **FR-105**: Today's statistics MUST count booked, waiting, in chair, done and no-show appointments and new
  consultations vs follow-ups — the provider's own for doctors, the branch's for others — matching the waiting list.
- **FR-106**: The waiting list's title MUST be a button that reloads the list and shows the time of the last good
  refresh; a failed reload MUST say so and keep the last list.
- **FR-107**: Waiting-list rows MUST be coloured by visit category (new consultation, follow-up, emergency) using
  design tokens, with a legend and a text label so colour is never the only signal.

#### Part F — Top bar

- **FR-108**: A bar MUST stay at the top of every signed-in page, including visits, with: the organisation's logo (its
  name when there is none), the patient search, a notifications bell, a waiting-list button, a main-menu button, the
  time-format and language switches and a user button (profile, sign out, sign out of all devices).
- **FR-109**: The main-menu button MUST collapse and expand the side menu (remembered per user) and, on narrow
  screens, open it as a drawer.
- **FR-110**: The bell MUST list alerts worked out from existing data — patients waiting for the user (providers),
  recalls due this week, follow-ups due this week, insurance cards expired or expiring within 30 days for patients
  booked in the next 7 days — each linking to its source; no notification is stored in this feature.
- **FR-111**: The waiting-list button MUST open today's waiting list in a side panel over any page and return to the
  same place when closed.
- **FR-112**: The Owner MUST be able to upload the organisation's logo (JPEG or PNG, at most 2 MB).

#### Part F — Pre-visit cards and people

- **FR-113**: Selecting a waiting-list row or a search result MUST open a pre-visit panel that starts nothing, with the
  patient card, the visit-and-file box and the treating doctor's card, and the actions the user may perform (open
  file, start or open the visit, edit).
- **FR-114**: The patient card MUST show photo (initials when none), name, file number, nationality, national ID,
  gender, age, date of birth, mobile and, once billing exists, the debt.
- **FR-115**: A patient MUST be able to have a photo (JPEG or PNG, at most 2 MB, uploaded by users who may update
  patients) and a nationality chosen from a country list in English and Arabic.
- **FR-116**: A user MUST be able to have an employee number (unique in the organisation), a default room of their
  branch and an uploaded photo (JPEG or PNG, at most 2 MB), maintained by administrators (photo also by the user).
- **FR-117**: The visit-and-file box MUST show visit type, visit category (FR-123), file type and, for insurance,
  company, class, policy number and name, card expiry, co-pay % and medication co-pay %, the number of follow-ups since
  the last consultation, the follow-up date, and an *Insurance details* button.

#### Part F — File type and coverage

- **FR-118**: A patient MUST have at most one current coverage: file type cash, discount (discount 0–100 %) or
  insurance (company, class, policy number, policy name, member number, card expiry, co-pay 0–100 %, medication co-pay
  0–100 %); patients without one are cash.
- **FR-119**: Changing the coverage MUST keep the previous one as history with its dates and who recorded it; coverage
  is recorded by users who may update patients and read by users who may read patients.
- **FR-120**: Administrators (Owner, Admin, Accountant) MUST maintain the organisation's insurance companies in English
  and Arabic; a company is deactivated, never deleted, and a deactivated company is not offered for new coverages.
- **FR-121**: An expired card MUST be shown as expired (red, with the date) wherever the coverage appears, and cards
  expiring within 30 days MUST be flagged.

#### Part F — Visit category and follow-up window

- **FR-122**: The Owner (Organization Write) MUST be able to set the organisation's follow-up window in days (1–365,
  default 14).
- **FR-123**: A visit's category MUST be *follow-up* when the patient has a completed new-consultation visit with the
  same provider whose date is within the window (inclusive, clinic time zone) and whose case was not closed;
  otherwise *new consultation*. Emergency appointments keep their own type for colour but are categorised by the same
  rule.
- **FR-124**: The category MUST be fixed on the visit when it starts and MUST NOT change afterwards; the waiting list,
  booking dialog and pre-visit box show the category the rule gives for today.
- **FR-125**: A provider MUST be able to set or clear *Treatment finished* on their in-progress or completed visit,
  closing the case so later visits within the window are new consultations; the action is audited.
- **FR-126**: The booking dialog MUST pre-fill the appointment type from the rule (follow-up or new) unless the user
  chose a type, replacing the current "returning patient" guess.
- **FR-127**: The visit-and-file box MUST show the number of follow-ups since the last new consultation with that
  provider and the follow-up date the doctor set on the last visit.

#### Part F — Patient search

- **FR-128**: Patient search MUST match name (English or Arabic, incl. middle name), file number, any phone (primary,
  secondary, WhatsApp; compared in the canonical form of §7 rule 3), national ID, email and exact date of birth, in
  both the header search and the full search.
- **FR-129**: The full search MUST offer filters for nationality, gender, age range, tags, city, referral source,
  status, file type, insurance company and last-visit date range, combined with AND, paged.
- **FR-130**: Each result MUST show photo, name, file number, national ID, mobile and age, and open the pre-visit
  panel or the patient hub.

### Key Entities *(include if feature involves data)*

- **Tooth condition (extended)**: gains a detail value per type, per-surface caries detail (ICDAS, radiographic
  depth), secondary and under-crown flags, and the new types (crown margin leakage, filling defect, open contact,
  peri-implant mucositis and peri-implantitis).
- **Tooth record (extended)**: gains a detail for missing teeth (closed gap, fresh extraction socket), chart-recorded
  mobility with date and recorder, and orthodontic markers.
- **Tooth procedure (extended)**: gains a structured material (free text kept for older rows) and the new kinds
  (removable partial and full denture, healing abutment, locator and bar attachments and overdentures, medicated
  dressing, incomplete root filling, apicoectomy). A removable denture covers several teeth as one record.
- **Finding (extended)**: gains a side (laterality) for findings without teeth.
- **Finding suggestion (derived)**: a coded suggestion from the chart for a visit, with a dismissed state per visit.
- **Perio exam (extended)**: gains a type, index rows recorded, per-site plaque, per-surface plaque and gingival
  indices, implant indices and status, recession set per tooth side, a per-tooth note, and a link to its periodontal
  assessment.
- **Periodontal assessment**: the suggested and confirmed diagnosis, stage, extent and grade with reasons, the risk
  factors, override reasons, the suggested and chosen recall interval and the next recall date; one per completed
  exam.
- **Microbiology sample**: patient, date, sites, laboratory, 12 species counts, who recorded it.
- **Import record**: who imported what file when, and which items were accepted or rejected.
- **Report (document)**: a generated PDF filed as a patient document of category *report*.
- **Appointment / Visit (extended)**: a visit-to-appointment link visible both ways; the appointment of a doctor's
  walk-in; the *In progress → Checked in* transition caused by a cancelled visit.
- **User preferences (extended)**: the new interface preferences listed in FR-097.
- **Organisation settings (extended)**: *voice dictation allowed* (off by default, changed only by the Owner,
  audited), the logo image and the follow-up window in days (default 14).
- **Patient (extended)**: photo and nationality.
- **User (extended)**: employee number (unique in the organisation), default room, uploaded photo.
- **Insurance company**: an organisation's list entry with English and Arabic names, active or deactivated.
- **Patient coverage**: the patient's file type (cash, discount, insurance) with discount %, or insurance company,
  class, policy number and name, member number, card expiry, co-pay % and medication co-pay %; one current per
  patient, earlier ones kept as history with dates and who recorded them.
- **Visit (extended)**: its visit category (new consultation or follow-up), fixed when it starts, and whether the
  doctor closed the case (*Treatment finished*), with who and when.
- **Alert (derived)**: a bell entry worked out from existing data; not stored.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: From the patient page, any section is reached in 1 click and any tooth's full history in at most 2
  clicks (today: visits need 3 clicks through the timeline; a tooth's records are in up to five places).
- **SC-002**: The patient header and overview appear in under 2 seconds for a patient with 5 years of records on the
  clinic's usual hardware.
- **SC-003**: A receptionist checks in a patient and records the intake from the Today board in at most 3 clicks plus
  typing; a doctor goes from the board to the visit in 1 click.
- **SC-004**: In 100% of tested cycles, an appointment and its visit agree (no appointment left *in progress* after
  its visit is cancelled; no appointment completed while its visit is open).
- **SC-005**: Patient alerts are visible on 100% of clinical screens (hub, visit, chart, perio exam, perio compare,
  plan) without scrolling.
- **SC-006**: Every item in the two reference inventories is either delivered or listed under *Out of scope* with a
  reason (0 silent omissions).
- **SC-007**: Recording a condition with its detail takes at most one more step than recording it without.
- **SC-008**: A full-mouth perio exam with depths, margins and bleeding takes no longer than with 019, and at least
  20% less with *copy from previous* on a maintenance exam.
- **SC-009**: 100% of the staging, grading, recall, Cairo, closed-pocket, area and statistics reference cases give
  the expected result.
- **SC-010**: 100% of anonymised exports contain no direct identifier (name, number, phone, email, address, note
  text, full birth date).
- **SC-011**: Exported FHIR files pass validation against the FHIR R4 base specification.
- **SC-012**: Every report is produced in under 10 seconds for a patient with 5 years of records.
- **SC-013**: 100% of new strings exist in English and Arabic; every new screen passes the Arabic mirroring checks.
- **SC-014**: No existing chart, perio or visit record changes how it is displayed, except where this feature adds
  detail on purpose.
- **SC-015**: From the dashboard, a doctor sees the pre-visit cards of the next waiting patient in 1 click and starts
  the visit in 1 more.
- **SC-016**: A waiting-list refresh from its title completes in under 1 second on the clinic's usual network.
- **SC-017**: A patient is found by any single identifier (name, file number, any phone, national ID, email, birth
  date) in under 2 seconds, in 100% of the reference searches.
- **SC-018**: 100% of the visit-category reference cases (same/other doctor, window edges, closed case, cancelled
  visit, setting change) give the expected category.
- **SC-019**: Every top-bar control is reachable from inside an open visit without leaving it.

## Assumptions

- **One feature by owner decision.** The stories are ordered so that implementation can proceed story by story; P1
  stories (hub, tooth history, cycle, visit page, chart detail, restorations) come first.
- **020 first.** The intake (vitals) and the receptionist's follow-up list come from 020; this feature shows them and
  adds recall rows to the follow-up list.
- **Conventions from 019 stay.** The gingival margin stays recession-positive (attachment level = depth + margin), the
  current probing order stays the default, entry still auto-advances, depth 0–15 and margin −5…+10 stay.
- **Fixed lists, not free text.** Every new code list is fixed; clinics extend findings through the clinical catalogue
  (017) as today, not through the chart lists.
- **The chart-derived suggestion table** is published with the feature (condition and detail → ICD-10-CM code from
  the 017 catalogue). Conditions with no matching code (for example peri-implant status) produce no suggestion.
- **Staging and grading** follow the 2018 AAP/EFP classification (Papapanou, Tonetti et al. 2018); bone loss is
  estimated from attachment loss and an average root length per tooth type unless the clinician enters a radiographic
  value. Suggestions never replace the clinician's decision.
- **Recall interval** follows Ramseier et al. 2019 (the limits table used by periodontalchart-online); the limits
  and modifiers are now in MVP v1.16 §10 rule P20 and are kept as reference cases.
- **Root surface areas** for the 3D estimate come from published average values per tooth type; the model is an
  estimate for communication and research, not a measurement.
- **Microbiology panel** is a fixed list of 12 species seeded per organisation (the common periodontal pathogen panel
  used by the reference), not editable in this feature.
- **Voice dictation** uses the browser's own speech recognition. Some browsers send audio to their vendor for
  recognition; the Owner must enable it for the organisation first (clarified 2026-10-01), each user opts in, the
  control says where audio goes, and no patient identifier is spoken or sent by the system.
- **Calibration** compares two exams of the same patient by two different examiners; a dedicated calibration patient
  is not required.
- **The Today board** is the waiting list of the clinic dashboard, the home page for users who may read
  appointments (clarified 2026-10-01, refined by session 2). The statistics card shows live counts only; §15's
  report figures stay with reporting (025).
- **Follow-up window** is counted per provider from the last completed new consultation; emergencies follow the same
  rule. Pricing of follow-ups (free or reduced) is decided by billing (022).
- **Coverage** is recorded only; how co-pay and discounts split an invoice, and what happens when a card expired
  before invoicing, are billing (022) decisions.
- **The bell** shows derived alerts; stored notifications and messages come with communication (023).
- **Dark mode** is a later feature; the top bar reserves no button for it in 021.
- **Photos and the logo** use the same file storage and content-type checks as documents (§16), outside the
  documents list.
- **Billing** (022) adds the balance, *Create invoice* and *Record payment* into the places this feature reserves.
- **Performance**: the header and overview come from one summary request; sections load on demand; nothing is cached
  across users.
- **Library**: React-Advanced-Odontogram is a reference for vocabulary, rules and artwork (MIT); its package, its
  browser-only storage and its developer features are not used.
