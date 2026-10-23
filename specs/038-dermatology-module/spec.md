# Feature Specification: Dermatology module — the second specialty, in beta

**Feature Branch**: `038-dermatology-module`

**Created**: 2026-10-23

**Status**: Draft

**Input**: User description: "Dermatology module — the second specialty, in beta (feature 038) — implements MVP Spec new §27
*Dermatology* (amendment v1.34; v1.33 is feature 037 reception decisions) on the existing clinical seams (clinical-hooks,
timeline / summary / alert / follow-up / planned-work / finding-suggestion sources, the guided-visit steps, the patient hub
tabs, documents, treatment plans, services, report documents), per docs/saas-docs PRODUCT_VISION §7 and the specs/README
second-specialty template; covers phases.md Phase 11 "Choose the specialty" (provisional choice: dermatology — the top
core-fit candidate in PRODUCT_VISION §7.3, already in the registry as requested on the skin region; flagged for the owner
because no pilot demand data exists yet), "Specialty module" and "Design-partner beta". Lesions on a body map, lesion
follow-up with dated observations and photographs, dermatology procedures with their settings, biopsies with a pathology
result to follow up, multi-session courses on treatment plans, a bilingual lesion summary and photo-consent form, ABCDE
warning signs, a catalogue seed only for organisations with the specialty, module keys and §20 permission pairs, registry
requested → beta, dental clinics see nothing new, no specialty columns on core tables, every string in English and Arabic."

## Context

The platform was built dental-first with a specialty-agnostic core (patients, scheduling, visits, findings catalogue,
treatment plans, documents, billing) and a module registry that switches specialty modules on only for organisations that
hold the specialty (MVP §25 P31–P33). The public site already measures demand for specialties that are not built yet.
This feature delivers the **second specialty** as a proof that a new specialty can be added on the same core without
touching dental behaviour.

**Provisional choice — dermatology (owner review pending).** The product vision (PRODUCT_VISION §7.3) scores the next
specialty on qualified requests, core fit, design partners, market and risk. No pilot demand exists yet, so the choice
uses the vision's own core-fit ranking: dermatology reuses the most of the core (photographs through documents, findings,
procedures through services, courses through treatment plans) and already sits in the registry on the *skin* region. The
owner may replace the choice after the pilot; the module ships as **beta** — visible only to clinics the platform owner
gives the specialty (design partners), never offered at self-service sign-up until it is moved to *available*.

## Clarifications

### Session 2026-10-23

Auto-answered after checking current practice online (owner review: `docs/todo-later.md` → *038*).

- Q: Which list of body sites should the body map use? → A: The British Association of Dermatologists' body-site
  classification (about 36 sites, scalp to soles, including flexures, genital and perianal sites) with a side (left /
  right / midline) and the view (front / back); no published standard fixes a finer count, and the BAD list is the one
  used in UK dermatology data sets.
- Q: When is a lesion flagged with warning signs? → A: When its latest observation has any one ABCDE feature (asymmetry,
  irregular border, colour variation, evolving, or a diameter of 6 mm or more), or when the doctor flags *clinical
  concern* by hand (for lesions ABCDE misses — small, amelanotic or nodular ones, the "ugly duckling"); guidance treats a
  single positive feature as reason to look further.
- Q: When does a biopsy leave the follow-up list? → A: Only when its result is recorded **and** the patient has been
  told (date and how — in person, phone, message); overdue after 14 days without a result (pathology services report
  within 7–10 days of receipt). Risk guidance stresses tracking from specimen to patient notification.
- Q: What consent choices does a photo consent hold? → A: Three separate yes/no choices — the clinical record, teaching
  (identifiable or not), publication (journals, books, social media) — with a printed note that a published image may
  not be withdrawable; adding a photograph needs a current *clinical record* consent or a recorded verbal consent.
- Q: Where are clinical photographs stored and who sees them? → A: As patient documents in the existing *photo* category
  (no new core category), so the documents module's rules apply unchanged — readable by Owner, Admin, Doctor and
  Assistant, never Receptionist or Accountant — and linked to lesions only through the module's own link records.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Map a patient's skin lesions (Priority: P1)

A dermatologist examining a patient marks each lesion on a body map (front and back views of the whole body, divided
into the standard named body sites, each with its side). Each lesion gets the next number for that patient and is described with its type (for example
macule, papule, plaque, nodule, vesicle, pustule, ulcer, scar, naevus), size in millimetres, colour, border, distribution
and a free note. The lesions appear as numbered markers on the map, in a list beside it, and on the patient's *Skin* tab
in the patient hub. A lesion that heals or is removed is marked resolved or excised and stays in the history.

**Why this priority**: the body map is the specialty's "chart" — the equivalent of the odontogram. Without it there is no
dermatology module; with it alone a clinic can already document every examination.

**Independent Test**: in a clinic holding the dermatology specialty, open a visit, add three lesions on two body sites
(front and back), edit one, mark one resolved; the patient's *Skin* tab shows the same three lesions with their numbers,
sites and statuses; a dental clinic's visit shows no body map.

**Acceptance Scenarios**:

1. **Given** an open visit in a dermatology clinic, **When** the doctor clicks a body site on the map and fills type, size
   and colour, **Then** a lesion numbered 1 is saved on that site, linked to the patient and the visit, and drawn as a
   numbered marker.
2. **Given** a patient with lesions 1–3, **When** a later visit adds a lesion, **Then** it is numbered 4 (numbers are per
   patient and never reused, even after a lesion is resolved).
3. **Given** a lesion, **When** the doctor marks it resolved or excised with a date, **Then** it leaves the active list,
   remains in the lesion history, and its marker shows the new status.
4. **Given** the map in Arabic, **When** the page is right-to-left, **Then** the body drawing is not mirrored (the
   patient's left stays on the viewer's right for the front view) and every label is in Arabic.
5. **Given** a dental-only clinic, **When** any visit or patient page opens, **Then** no body map, *Skin* tab or
   dermatology action appears and the dermatology endpoints refuse with "not in your plan".

---

### User Story 2 - Follow a lesion over time with photographs (Priority: P1)

At each visit the doctor (or an assistant taking photographs) adds an observation to a lesion: the date, its size, the
ABCDE answers (asymmetry, irregular border, colour variation, diameter, evolving) and a note, and attaches one or more
photographs. Photographs are stored like any patient document and linked to the lesion and the visit. On the lesion's
page the doctor picks two dated photographs and sees them side by side (before / after) with their dates and sizes.

**Why this priority**: following lesions over time and comparing photographs is the core clinical value of a dermatology
record (skin-cancer surveillance, treatment response).

**Independent Test**: record two observations of the same lesion a month apart, each with a photograph; compare them side
by side in two clicks; the second observation's larger size and *evolving* answer flag the lesion with warning signs.

**Acceptance Scenarios**:

1. **Given** a lesion, **When** an observation with a photograph is saved, **Then** the photograph is stored as a patient
   document (category *photo*), linked to the lesion and the visit, and appears in the lesion's gallery and
   the patient's documents.
2. **Given** a lesion with two or more photographs, **When** the doctor chooses *Compare* and two photographs, **Then**
   they show side by side with their dates and recorded sizes.
3. **Given** an observation whose ABCDE answers include at least one warning sign or a diameter of 6 mm or more,
   **When** it is saved, **Then** the lesion is flagged *warning signs* on the map, in the list, and in the patient hub's
   summary until a later observation clears it or a biopsy result is recorded; the doctor can also flag *clinical
   concern* by hand on a lesion ABCDE does not catch.
4. **Given** an assistant without the recording grant for lesions, **When** they open the lesion, **Then** they can add
   photographs and observations but cannot create, edit or resolve lesions.
5. **Given** a role without the dermatology read grant (receptionist, accountant), **When** they open the patient,
   **Then** no lesion, observation or clinical photograph is shown or downloadable.

---

### User Story 3 - Biopsy and pathology result (Priority: P2)

When the doctor takes a biopsy of a lesion (shave, punch, incisional or excisional), it is recorded on the lesion with the
date, the method, the laboratory and the specimen label. The biopsy then waits for its result: it appears on the clinic's
follow-up list and, once overdue, in the doctor's alerts. When the pathology report arrives, the doctor records the
histological diagnosis (chosen from the catalogue or typed), the margins and the report (attached as a document), and then
records when and how the patient was told. The lesion's status follows the result (for example excised, or flagged for
further treatment).

**Why this priority**: a lost pathology result is one of the most serious safety failures in dermatology; tracking each
biopsy until its result is recorded closes that loop.

**Independent Test**: record a biopsy on a lesion; it appears on the follow-up list; after 14 days without a result it
appears in the doctor's alerts; recording the result shows the diagnosis on the lesion and stops the overdue alert; recording that the patient was told
removes it from the follow-up list.

**Acceptance Scenarios**:

1. **Given** a lesion, **When** the doctor records a punch biopsy sent to a laboratory, **Then** the biopsy is saved as
   *awaiting result* and appears on the follow-up list with the patient, lesion number, method and days waiting.
2. **Given** a biopsy awaiting its result for more than the clinic's expected turnaround (14 days by default), **When** the
   doctor opens the alerts, **Then** an overdue-biopsy alert leads to that lesion.
3. **Given** a biopsy awaiting its result, **When** the doctor records the diagnosis, margins and attaches the report,
   **Then** the biopsy is *resulted*, leaves the alerts, the result shows on the lesion and the patient's
   timeline, and the lesion's warning flag is cleared; it stays on the follow-up list as *patient to be told* until the
   doctor records the date and way the patient was informed.
4. **Given** a biopsy, **When** it is recorded, **Then** the biopsy can also be charged through the visit's procedures
   (the biopsy service) without entering it twice.

---

### User Story 4 - Dermatology procedures, settings and treatment courses (Priority: P2)

A dermatology clinic gets a starter catalogue of dermatology services (consultation, cryotherapy, biopsies, excision,
electrocautery, intralesional injection, chemical peel, laser and light sessions, phototherapy, botulinum and filler
injections, patch testing) that the clinic can price, rename, deactivate or extend like any service. When a procedure is
recorded in a visit, the doctor can record its settings: for a laser or light session the device, wavelength, fluence,
spot size, pulse count and treated area; for cryotherapy the number of cycles and freeze time; for an injection the
product, dose or units and sites. Repeated sessions (for example six laser sessions four weeks apart) are planned as a
course on the existing treatment plans, and each session done is ticked off from the plan and billed like any procedure.

**Why this priority**: procedures and courses are how a dermatology clinic earns; reusing services, plans and billing
proves the core carries a second specialty.

**Independent Test**: a newly enabled dermatology clinic sees the dermatology services; plan a six-session laser course;
record session 1 in a visit with its settings; the plan shows 1 of 6 done and the visit's invoice draft includes the
session.

**Acceptance Scenarios**:

1. **Given** a clinic that has just been given the dermatology specialty, **When** the services list opens, **Then** the
   dermatology starter services are present (bilingual names, default price 0 until the clinic sets one), and a second
   enabling never duplicates them or overwrites the clinic's edits.
2. **Given** a laser service recorded in a visit, **When** the doctor opens the procedure, **Then** a *Settings* section
   offers the laser fields; saved settings show on the procedure, in the visit summary and on the printed lesion summary.
3. **Given** a treatment plan with a six-session course, **When** session 1 is done in a visit, **Then** the plan shows one
   of six complete and the remaining sessions stay planned.
4. **Given** a procedure linked to a lesion, **When** it is saved, **Then** it appears in that lesion's history.

---

### User Story 5 - Photo consent and printouts (Priority: P2)

Before clinical photographs are taken, the clinic records the patient's photo consent: for the clinical record only, and
optionally for teaching and for publication, each answered yes or no, with the date, who recorded it and an optional
signed copy attached. A bilingual consent form can be printed to sign. The doctor can print a bilingual lesion summary for
the patient or a referral: the body map with numbered lesions, each lesion's details, latest observation, photographs
chosen for print and biopsy results.

**Why this priority**: clinical photographs are sensitive personal data under the PDPL; consent and a shareable summary are
expected by patients and referring doctors.

**Independent Test**: record a consent (record only), print the consent form in Arabic and English; take a photograph;
print the lesion summary showing the map, three lesions and one photograph.

**Acceptance Scenarios**:

1. **Given** a patient without a recorded photo consent, **When** someone adds a photograph, **Then** they are asked to
   record the consent first (or to confirm that the patient consented verbally, which is recorded as a consent for the
   clinical record with the person and time).
2. **Given** a recorded consent, **When** the patient withdraws it, **Then** the withdrawal is recorded with its date, no
   new photograph can be added until a new consent, and existing photographs stay in the record (they are part of the
   medical record) but are no longer offered for teaching or publication.
3. **Given** a patient's lesions, **When** the doctor prints the lesion summary, **Then** it shows the clinic's letterhead,
   the patient, the body map with numbered markers, each lesion's details, the latest observation, chosen photographs and
   biopsy results, in the chosen language, right-to-left in Arabic.
4. **Given** the consent form, **When** it is printed, **Then** it lists the three consent choices in plain words in the
   chosen language with signature lines.

---

### User Story 6 - Enable the specialty for design-partner clinics (Priority: P3)

The platform owner gives the dermatology specialty to a design-partner clinic from the console. The clinic's plan must
include the dermatology module (the trial and the paid plans include it as a placeholder until pricing is decided). From
then on the clinic's doctors see the body map in visits, the *Skin* tab, the dermatology catalogue and services. The
registry shows dermatology as *beta*: the public site offers early access and the design-partner programme instead of a
trial, and self-service sign-up still lists only available or partly covered specialties. Removing the specialty hides the
module again while keeping every record readable.

**Why this priority**: the module is only useful once a clinic can have it; the beta gate protects other clinics and keeps
the public claims honest until the design partners have walked it.

**Independent Test**: in the console, give a test clinic dermatology; its doctor sees the body map; a dental clinic sees
nothing; the public site's dermatology page says early access; remove the specialty — the lesions stay readable, nothing
can be added.

**Acceptance Scenarios**:

1. **Given** a clinic without dermatology, **When** the platform owner adds the specialty, **Then** the dermatology
   catalogue and starter services are added for that clinic once, and the clinic's next session shows the module.
2. **Given** the registry, **When** this feature is deployed, **Then** dermatology moves from *requested* to *beta* with its
   included coverage lines (body map, lesion follow-up and photographs, biopsies, procedures and courses, consent and
   printouts), and the public site's status screen for dermatology shows early access and the design-partner form.
3. **Given** self-service sign-up, **When** a visitor chooses a specialty, **Then** dermatology is not selectable while it
   is in beta.
4. **Given** a clinic whose dermatology specialty is removed, **When** its staff open a patient, **Then** existing lesions,
   observations, photographs and biopsy results stay readable and every dermatology write is refused.

### Edge Cases

- A patient seen in a clinic that holds both dentistry and dermatology: the visit offers both the dental chart and the
  body map; each specialty's step appears only once.
- A lesion recorded on the wrong site: the doctor moves it to another site; its number stays and the move is audited.
- A lesion deleted by mistake on the same day it was created with no observations, photographs or biopsies: it can be
  removed (soft delete); otherwise it can only be resolved.
- Two doctors editing the same lesion at once: the last save wins and the earlier editor is told the lesion changed.
- A photograph larger than the document limit, or not an image (JPEG, PNG, TIFF): refused with the documents module's
  usual message; HEIC from phones is not accepted in this version.
- A biopsy result that does not match any catalogue diagnosis: typed as free text; it still clears the follow-up.
- A biopsy cancelled (specimen lost or not sent): marked cancelled with a reason; it leaves the follow-up list.
- A visit cancelled after lesions were added in it: the lesions stay (they describe the patient), their link to the
  cancelled visit is kept for the record.
- Support sessions (read-only operator access) can read but never write dermatology records; clinical photographs are
  shown only after the clinic's Owner approved full access, as for other documents.
- Exports: the whole-clinic export (034) includes the new dermatology records; the clinical
  FHIR export (021) does not include them in this version.
- Deleting a clinic (034): dermatology records are removed with the clinic's other clinical data.

## Requirements *(mandatory)*

### Functional Requirements

**Specialty and module**

- **FR-001**: The specialty registry MUST list dermatology as *beta* with included coverage lines and its body region
  (*skin*); a deploy MUST move an existing *requested* dermatology entry to *beta* without changing operator edits to its
  names or summary.
- **FR-002**: The module registry MUST have a dermatology records module tied to the dermatology specialty; a clinic MUST
  be entitled to it only when it holds the dermatology specialty and its plan (or an override) includes the module, under
  the existing entitlement rules.
- **FR-003**: When a clinic is entitled, the clinic app MUST show the body map in the visit (as its own guided-visit step),
  a *Skin* tab in the patient hub, and the dermatology actions; when not entitled, none of these MUST appear and the
  dermatology endpoints MUST refuse writes with *not in your plan* while keeping existing records readable.
- **FR-004**: Giving a clinic the dermatology specialty MUST add the dermatology catalogue entries and starter services for
  that clinic once (insert-only: never duplicated, never overwriting the clinic's edits); dental clinics MUST receive none.
- **FR-005**: Self-service sign-up MUST NOT offer dermatology while it is in beta; the public site MUST show its early-access
  status screen.

**Lesions and body map**

- **FR-006**: A lesion MUST belong to one patient, carry a per-patient number that is never reused, a body site from a fixed
  bilingual list (the British Association of Dermatologists' body-site classification) with a side (left, right,
  midline) and a view (front, back), a type, morphology details (size in mm with up to one decimal, colour, border,
  distribution), a status (active, resolved, excised) with its date, an optional note, the visit it was first recorded in,
  and who recorded it.
- **FR-007**: Doctors (and Owners/Admins) MUST be able to create, edit, move to another site, and resolve lesions; a lesion
  without observations, photographs or biopsies MAY be deleted on the day it was created; every change MUST be audited.
- **FR-008**: The body map MUST show front and back views with every body site selectable by pointer and by keyboard (a
  list of sites as the equal path), numbered markers for the patient's lesions, a status style per lesion, and a warning
  style for flagged lesions; the drawing MUST NOT be mirrored in right-to-left layouts.

**Observations and photographs**

- **FR-009**: An observation MUST record its date, the lesion's size, the five ABCDE answers (each yes / no / not
  assessed), an optional dermoscopy note and an optional free note, the visit, and who recorded it.
- **FR-010**: A lesion MUST be flagged *warning signs* when its latest observation answers yes to any of asymmetry,
  irregular border, colour variation or evolving, or records a diameter of 6 mm or more; the doctor MUST also be able to
  flag or unflag *clinical concern* by hand; the ABCDE flag MUST clear when a later observation has none of these or a
  biopsy result is recorded (a manual flag clears only by hand).
- **FR-011**: Photographs MUST be stored through the existing documents module (same size, type, privacy and permission rules,
  existing category *photo*) and linked to the lesion and, when taken in a visit, to the visit; unlinking a photograph
  from a lesion is a lesion edit (Owner, Admin, Doctor) and archives the document (restorable).
- **FR-012**: The lesion page MUST let the viewer compare any two of its photographs side by side with their dates and
  recorded sizes.

**Biopsies**

- **FR-013**: A biopsy MUST record the lesion, date, method (shave, punch, incisional, excisional), laboratory, specimen
  label, status (awaiting result, resulted, cancelled with a reason) and, when resulted, the histological diagnosis
  (catalogue entry or free text), margins (clear, involved, not stated), result date, an optional attached report, and the date and way
  (in person, phone, message) the patient was told.
- **FR-014**: Biopsies awaiting a result, and resulted biopsies whose patient has not yet been told, MUST appear on the
  follow-up list; those waiting longer than the clinic's expected
  turnaround (default 14 days) MUST appear in the recording doctor's alerts (and Owners/Admins with the read grant).
- **FR-015**: Recording a result MUST remove the biopsy from the alerts, add it to the patient's timeline and clear the
  lesion's ABCDE warning flag; recording that the patient was told MUST remove it from the follow-up list.

**Procedures and courses**

- **FR-016**: The dermatology starter services MUST be bilingual, priced 0 until the clinic sets a price, and behave like any
  service (edit, deactivate, add more).
- **FR-017**: A procedure recorded in a visit with a dermatology service MUST accept optional settings by kind (laser or
  light: device, wavelength nm, fluence J/cm², spot size mm, pulse count, treated area; cryotherapy: cycles, freeze time
  s; injection: product, dose or units, sites) and MAY be linked to one or more lesions.
- **FR-018**: Multi-session courses MUST use the existing treatment plans and planned procedures; completing a session MUST
  follow the existing plan rules; no plan behaviour MUST change for dental clinics.

**Consent and printouts**

- **FR-019**: A photo consent MUST record three separate yes/no choices (clinical record, teaching, publication — the
  printed form warns that a published image may not be withdrawable), the date, who recorded it,
  an optional signed copy (document), and a withdrawal date; the latest consent applies.
- **FR-020**: Adding a photograph without a current consent for the clinical record MUST require recording one first, or
  confirming verbal consent (recorded as a consent for the clinical record by the person adding the photograph).
- **FR-021**: The clinic app MUST print a bilingual lesion summary (letterhead, patient, body map with markers, lesion
  details, latest observation, chosen photographs, biopsy results) and a bilingual photo-consent form, right-to-left in
  Arabic, through the existing report documents.

**Permissions, privacy and audit**

- **FR-022**: New permission pairs MUST follow the §20 pattern: read — Owner, Admin, Doctor, Assistant; record lesions and
  biopsies — Owner, Admin, Doctor; add observations and photographs — Owner, Admin, Doctor, Assistant; consent — Owner,
  Admin, Doctor, Assistant; Receptionist and Accountant none.
- **FR-023**: Every dermatology record MUST belong to one organisation, be protected by row-level security, and be included
  in the whole-clinic export (034) and removed with a deleted clinic.
- **FR-024**: Every write MUST be validated and audited; reading clinical photographs MUST be audited as a sensitive read,
  as for other documents.
- **FR-025**: The patient hub summary MUST include the patient's lesion counts and flagged lesions for viewers with the read
  grant, and the patient timeline MUST include lesion creation, observations with photographs, biopsies and results.
- **FR-026**: Every new screen text, print and message MUST exist in English and Arabic.
- **FR-027**: No core table (patients, visits, procedures, documents, plans, services, catalogue) MUST gain a
  dermatology-specific column; links MUST live in the module's own records.

### Key Entities *(include if feature involves data)*

- **Lesion**: one skin lesion of a patient — per-patient number, body site and view, type, morphology (size, colour,
  border, distribution), status and status date, note, first visit, recorder, warning flag. Belongs to a patient and an
  organisation; a manual *clinical concern* flag besides the ABCDE one.
- **Lesion observation**: a dated look at one lesion — size, ABCDE answers, dermoscopy note, note, visit, recorder.
- **Lesion photograph link**: joins a patient document (clinical photograph) to a lesion and optionally an observation.
- **Biopsy**: a specimen taken from a lesion — method, laboratory, specimen label, status, result (diagnosis, margins,
  date, report document), patient notification (date, way), the visit and the procedure that charged it.
- **Procedure settings**: optional settings recorded for one visit procedure (laser / cryotherapy / injection fields) and
  the lesions it treated.
- **Photo consent**: a patient's consent choices (clinical record, teaching, publication), date, recorder, signed copy,
  withdrawal.
- **Body site** (reference list, not stored per clinic): the BAD body-site classification with bilingual names, the view
  (front / back) each site is drawn on, and whether it takes a side.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A doctor records a new lesion with site, type, size and colour in under 60 seconds and at most 3 clicks from
  the open visit.
- **SC-002**: Comparing two photographs of a lesion takes at most 2 clicks from the lesion.
- **SC-003**: 100 % of biopsies awaiting a result appear on the follow-up list, and 100 % of those past the turnaround
  appear in alerts, until their result is recorded and the patient told,
  or they are cancelled.
- **SC-004**: A clinic without the dermatology specialty shows 0 dermatology screens, actions or catalogue entries, and its
  existing dental behaviour is unchanged (the whole existing test suite stays green).
- **SC-005**: Receptionists and accountants can see 0 lesions, observations or clinical photographs.
- **SC-006**: Every dermatology screen and print exists in both languages and reads correctly right-to-left in Arabic.
- **SC-007**: A design-partner clinic can be enabled from the console and record its first lesion in under 5 minutes.

## Assumptions

- **Provisional specialty**: dermatology is chosen by core fit, not by measured demand (none exists before the pilot); the
  owner may replace it — the choice, the coverage wording and the beta → available move are owner items.
- **Beta only**: the module is offered to design partners by the platform owner; *available* (and self-service sign-up)
  waits for the design partners' acceptance walk, outside this feature.
- **Plans**: the trial and the paid placeholder plans include the dermatology module key (pricing and packaging are the
  owner's D4 decision); the specialty is what actually gates it.
- **Catalogue**: the starter catalogue is a reviewed but not clinically signed list (ICD-10-CM L00–L99 common codes,
  frequent symptoms and signs, common skin neoplasms D22/D23/C43/C44 as diagnoses for biopsy results); clinical review is an
  owner item (like D18 for dental coverage texts).
- **Turnaround**: the expected biopsy turnaround is 14 days for every clinic in this version (a clinic setting may come later).
- **Body map art**: an original vector drawing made for the clinic app (no third-party artwork), separate from the public
  site's figure.
- **Photographs**: taken with any camera or phone and uploaded as JPEG/PNG/TIFF; no in-app camera capture, dermoscope
  integration or automated lesion analysis in this version.
- **Out of scope**: teledermatology, AI lesion scoring, total-body photography with automatic mapping, aesthetic
  before/after marketing galleries, insurance coding specific to dermatology, clinical FHIR export of dermatology records.
- **Dependencies**: module registry and entitlements (028), specialty registry (028/033), documents (012), treatment plans
  (011), services and billing (022), findings catalogue (017), follow-ups (020), alerts and hub summary/timeline (021),
  report documents (021/022), whole-clinic export and deletion (034).
