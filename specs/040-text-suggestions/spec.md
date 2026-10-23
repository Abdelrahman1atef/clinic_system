# Feature Specification: Text Suggestions for Long Text Fields

**Feature Branch**: `040-text-suggestions`

**Created**: 2026-10-23

**Status**: Draft

**Input**: User description: "Text suggestions for long text fields — the owner's request of 2026-10-23: 'For any note or
text field — especially the ones where people write long text like the examination, or patient fields like this — make
a button that opens a dialog to put just suggested text, full and direct, without needing to write long text, like
templates.' Implements MVP v1.36 §3 *Text Suggestions Amendment* (rules S1–S10) and the §20 *Text Suggestions* rows;
covers phases.md: Phase 6 polish 'Text suggestions for long text fields' (040). Scope: server + client."

## Background

Doctors, assistants and the front desk type the same sentences many times a day: "Pain on chewing on the lower left for
one week", "Oral hygiene instructions given", "Patient asked to reschedule". The clinic app has about forty long
free-text fields (visit notes, procedure notes, plan notes, booking notes, reasons, document descriptions, message text)
and none of them helps the writer. The owner asked for a button on every such field that opens a list of ready,
complete sentences that go into the field with one click.

## User Scenarios & Testing *(mandatory)*

### User Story 1 — Insert ready text into a long field (Priority: P1)

A doctor on an open visit presses *Suggestions* next to *Chief complaint*. A dialog lists the clinic's sentences for a
chief complaint in the doctor's language first (then the other language), under *Clinic* and *Mine*, with a search box.
One click puts a sentence into the field; a second click adds another on a new line; *Done* closes the dialog with the
field filled and nothing lost.

**Why this priority**: it is the owner's request — writing less on every visit.

**Independent Test**: open a visit as a doctor, press *Suggestions* beside *Chief complaint*, click two suggestions →
the field holds both sentences on two lines; type in the middle of the text, open the dialog again and click one → it
goes in at the cursor; search "مضغ" → only matching Arabic and English suggestions remain.

**Acceptance Scenarios**:

1. **Given** a long free-text field the user may edit and the *Text Suggestions Read* grant, **When** the field is
   shown, **Then** a *Suggestions* button sits on the field's label row; a disabled or read-only field has none.
2. **Given** the dialog is open, **When** it loads, **Then** it lists the active clinic suggestions of that kind of field
   and the user's own ones, grouped *Clinic* and *Mine*, the reader's language first.
3. **Given** an empty field, **When** a suggestion is clicked, **Then** the field holds exactly that text; **given** a
   field with text and no cursor inside it, **Then** the text is added on a new line; **given** the user had placed the
   cursor inside the text, **Then** it goes in at the cursor (replacing a selection).
4. **Given** several clicks in a row, **When** the dialog stays open, **Then** each suggestion is added after the
   previous one; *Done* (or Escape) closes the dialog and the field keeps everything.
5. **Given** a field with a maximum length, **When** the suggestion would make the text too long, **Then** nothing is
   inserted and the dialog says so.
6. **Given** a search word, **When** typed, **Then** only suggestions whose title or text contain every word remain
   (Arabic letter forms, diacritics and digits folded as in the catalogue search).

---

### User Story 2 — Keep my own suggestions (Priority: P1)

A doctor writes a long examination note they use often and presses *Save current text as my suggestion*: the title is
the first line (editable), the language is guessed from the text (editable), and the suggestion appears under *Mine*
next time, for that kind of field only. They can edit or delete their own suggestions from the dialog; nobody else
sees them.

**Why this priority**: every doctor has their own phrases; a clinic-wide list alone would not cover them.

**Independent Test**: type a note, *Save current text as my suggestion*, close, reopen → it is under *Mine*; sign in as
another doctor → it is not listed; edit its title, delete it → gone.

**Acceptance Scenarios**:

1. **Given** a field with text, **When** *Save current text as my suggestion* is pressed, **Then** a short form shows the
   title (first line, at most 80 characters), the text (at most 2,000) and the language; *Save* stores it as the user's.
2. **Given** another user's personal suggestion, **When** anyone else lists, edits or deletes it, **Then** it does not
   exist for them (not found).
3. **Given** a user without *Text Suggestions Write*, **When** they save, **Then** it can only be personal.

---

### User Story 3 — Manage the clinic's suggestions (Priority: P2)

An Owner or Admin opens *Administration → Text suggestions*, picks a kind of field and a language, and adds, edits,
reorders, deactivates or deletes the clinic-wide sentences everyone sees. A new clinic starts with a bilingual starter
set for every kind of field.

**Why this priority**: the clinic's list is what most users will use; the starter set makes the button useful on day one.

**Independent Test**: as the Owner open *Text suggestions*, choose *Chief complaint* / *English*, add one, move it to the
top, deactivate another → the visit dialog shows the new one first and not the deactivated one.

**Acceptance Scenarios**:

1. **Given** the *Text Suggestions Write* grant, **When** the page opens, **Then** it lists the clinic-wide suggestions
   of the chosen kind and language (active and inactive, never other users' personal ones).
2. **Given** a suggestion, **When** *Move up* / *Move down* is pressed, **Then** its order changes for every user.
3. **Given** a new clinic (console, sign-up, bootstrap) or an existing one at the next start, **When** it is provisioned,
   **Then** the starter suggestions are inserted once; a suggestion the clinic edited or deleted is never written again.
4. **Given** a user without the grant, **When** they open the page or call its API, **Then** it is refused (403).

### Edge Cases

- The field is inside another dialog (procedure, booking, plan): the suggestions dialog opens on top; pressing Enter in
  its search box never submits the form underneath.
- A suggestion in the other language goes in as written; the field keeps its own direction (`dir="auto"` fields follow
  the text).
- A support session (read-only) can insert text but saving a suggestion is refused like any write.
- A suspended clinic (read-only) still lists suggestions; saving is refused.
- A deleted clinic's suggestions are deleted with it; the whole-clinic export includes them.
- A user may keep at most 200 personal suggestions (409 beyond).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Every long free-text field of the clinic app listed in plan.md *Field → context* MUST offer the
  *Suggestions* button for users holding Text Suggestions Read, and MUST NOT when the field is disabled or read-only.
- **FR-002**: The kind of field (`context`) MUST come from a fixed list in code mirrored on the client: `chief_complaint`,
  `clinical_notes`, `examination_notes`, `follow_up_notes`, `procedure_notes`, `plan_notes`, `intake_note`,
  `appointment_notes`, `cancellation_reason`, `perio_notes`, `derm_notes`, `document_notes`, `message_text`,
  `billing_notes`.
- **FR-003**: A suggestion MUST have a context, a language (`ar` / `en`), a title (1–80 characters), a text (1–2,000), an
  order, an active flag, and is either clinic-wide (no owner) or personal (owned by one user); deleting is soft.
- **FR-004**: `GET /text-suggestions?context=&q=` MUST return the active clinic-wide suggestions of the context plus the
  caller's own, each marked `clinic` or `mine`, ordered by order then title; `q` filters by folded words.
- **FR-005**: Creating a clinic-wide suggestion, and editing or deleting one, MUST need Text Suggestions Write; any user
  with Text Suggestions Read MAY create, edit and delete their own personal suggestions; another user's personal
  suggestion MUST read as not found.
- **FR-006**: `GET /text-suggestions/manage?context=` MUST list the clinic-wide suggestions including inactive ones, for
  Text Suggestions Write only.
- **FR-007**: Every write MUST be validated and audited (create, update, soft delete).
- **FR-008**: The table MUST be under forced row-level security, classified for clinic export (exported) and deletion
  (deleted).
- **FR-009**: Starter suggestions (both languages, every context) MUST be inserted once per organisation, insert-only by a
  seed key, on every creation path (createOrganization, the console's and sign-up's provisioning) and at boot for
  existing clinics, never by a migration.
- **FR-010**: Permissions: Text Suggestions Read — all six system roles; Write — Owner and Admin; an essential module
  (never switched off by a plan); existing organisations' system roles receive the grants once by a migration data step.
- **FR-011**: Inserting MUST follow S5 (empty field → the text; cursor inside → at the cursor; otherwise on a new line)
  and never exceed the field's maximum length.
- **FR-012**: The dialog MUST work with the keyboard only and in Arabic (right to left), with every string in both
  languages.
- **FR-013**: The administration page `/admin/text-suggestions` (*Text suggestions* / *النصوص المقترحة*) MUST list by
  context and language, and add, edit, reorder (move up / down), activate / deactivate and delete clinic-wide
  suggestions, behind Text Suggestions Write.

### Key Entities

- **TextSuggestion**: organisation, owner (empty = clinic-wide), context, language, title, body, sort order, active,
  seed key (starter rows), folded search text, timestamps, soft delete.

## Success Criteria *(mandatory)*

- **SC-001**: A chief complaint of two standard sentences takes at most 3 clicks from the open visit (button, two
  suggestions) and no typing.
- **SC-002**: Every field in the plan's mapping shows the button (client wiring test per component family).
- **SC-003**: A second provisioning run adds no row; another clinic never sees a row (two-clinic tests).
- **SC-004**: Server and client suites, lint, typecheck and the client bundle budget stay green.

## Assumptions

- Seed texts are short, general dental-clinic phrases (no patient data); the clinic reviews and edits them
  (`docs/todo-later.md`).
- The client filters the loaded list locally as the user types; the server `q` serves the same rule for other callers.
- Patient medical notes have no free-text field in the app today, so no `patient_notes` context is created (the brief's
  "if they exist").
