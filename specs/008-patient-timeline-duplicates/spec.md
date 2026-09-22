# Feature Specification: Patient Timeline, Duplicates and Numbering

**Feature Branch**: `008-patient-timeline-duplicates`

**Created**: 2026-09-22

**Status**: Ready for planning

**Input**: User description: "Patient unified timeline and duplicate detection — implements Spec §7 Module 3 "Unified Patient Timeline" (summary card with alerts and balance, chronological timeline, quick actions), business rules 3 (duplicate warning on phone + first_name + last_name), 5 (last_visit_date) and 7 (allergy/chronic-condition alerts), endpoints GET /api/v1/patients/:id/timeline and GET /api/v1/patients/duplicates, and the §7 Redis caching strategy; covers phases.md Phase 2 "Patient profile page" ⚠ (skeleton only) and "Duplicate patient detection"."

**Spec sections implemented**: §7 Module 3 — Unified Patient Timeline, business rules 1 (per-organisation prefix, sequence-safe), 3, 6, 7; endpoints `GET /patients/:id/timeline`, `/patients/:id/appointments`, `/patients/:id/balance` (structure, filled by 013), `POST /patients/search` (advanced), `GET /patients/duplicates`; §7 Redis caching (profile 5 min, search 2 min, invalidate on update); §19 `patients` indexes incl. the GIN trigram name index; §21 Patient edge cases 1, 3, 4, 5 (2 lands with 013).

**phases.md items covered**: Phase 2 "Patient profile page" ⚠, "Duplicate patient detection"; retires the "patient_number by row count" and "patients §19 indexes" drift.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The profile tells the whole story (Priority: P1)

Opening a patient shows who they are, prominent alerts (allergies, chronic conditions, current medications, repeat no-shows), the financial summary (placeholder zeros until billing ships), quick actions, and a single chronological timeline mixing appointments and audit events (later: encounters, treatment plans, documents, payments, messages) with a type filter.

**Acceptance Scenarios**:

1. **Given** a patient with two appointments and an edit in the audit log, **When** `GET /patients/:id/timeline`, **Then** items are returned newest first with `type`, `date`, `title`, `status`, `ref` and the three items appear.
2. **Given** `?types=appointment`, **Then** only appointment items.
3. **Given** a patient with allergies, **Then** the profile shows an alert banner listing them (rule 7); with `no_show_flag`, a repeat no-show warning.
4. **Given** the profile page, **Then** *Book appointment* opens the booking flow with the patient preselected; other quick actions are disabled with a "coming with module X" hint.

---

### User Story 2 - Duplicates are caught at registration (Priority: P1)

While registering, once phone, first and last name are filled, the form checks for existing patients with the same phone and name and shows a warning listing them with links; the receptionist may proceed anyway (rule 3, edge case 1).

**Acceptance Scenarios**:

1. **Given** an existing "Sara Ali +9665…", **When** `GET /patients/duplicates?phone=…&first_name=sara&last_name=ALI`, **Then** the match is returned (case-insensitive, phone normalised).
2. **Given** the same data submitted with `POST /patients`, **Then** 201 and the response carries `possible_duplicates` (non-blocking).
3. **Given** no match, **Then** `[]` and no warning.

---

### User Story 3 - Numbers are safe and searchable (Priority: P2)

Patient numbers come from a per-organisation counter with the organisation's prefix (default `P-`), never from a row count; two concurrent registrations get distinct numbers. Advanced search filters by text, tags, gender, status, city, referral source and age range with pagination; searches and profiles are cached briefly.

**Acceptance Scenarios**:

1. **Given** ten concurrent registrations, **Then** ten distinct sequential numbers.
2. **Given** the organisation prefix changed to `MC-`, **Then** the next patient is `MC-00001`… (counter per organisation).
3. **Given** `POST /patients/search { tags: ["vip"], gender: "female", min_age: 18 }`, **Then** only matching active patients, paginated with `total`.
4. **Given** a minor (< 18) without emergency contact, **When** registering, **Then** 400 with `emergency_contact_name`/`emergency_contact_phone` errors (edge case 5).

### Edge Cases

- Deleted (inactive) patients still appear in duplicate checks (flagged `status`), so a re-registration is warned about.
- Timeline of a patient from another organisation → 404.
- Cache: a profile read after an appointment change reflects the change (appointment writes invalidate the patient cache).
- Prefix validation: 1–5 uppercase letters/digits followed by `-`.

## Requirements *(mandatory)*

- **FR-001**: `organizations.patient_number_prefix` (default `P-`), a per-organisation counter table `sequence_counters(organization_id, name, value)` updated atomically; `patient_number = prefix + zero-padded counter`; §19 indexes `(branch_id, status)`, `(phone)`, GIN trigram on the full name (pg_trgm).
- **FR-002**: `GET /patients/:id/timeline?types=&take=` aggregating registered sources (appointments; audit entries about the patient); modules 009–014 register further sources.
- **FR-003**: `GET /patients/duplicates` (phone + first/last name, case-insensitive, org-wide incl. inactive) and `possible_duplicates` on the create response.
- **FR-004**: `GET /patients/:id/appointments` (paginated), `GET /patients/:id/balance` (structure `{ total_billed, total_paid, outstanding, pending_module }`, real values in 013), `POST /patients/search` (filters + pagination).
- **FR-005**: Minor patients require emergency contact name and phone.
- **FR-006**: Redis: profile 300 s, search 120 s, invalidated on patient writes and appointment writes for that patient.
- **FR-007**: Client: profile with alerts, financial card, quick actions, filterable timeline; registration form with duplicate warning, emergency contact, allergies/chronic/medications/tags; patients list with advanced filters + pagination; en/ar.
- **FR-008**: Existing patient tests keep passing; §20 permissions unchanged (`patients:read` for the new reads).

## Success Criteria

- **SC-001**: Server tests: timeline aggregation/filter, duplicates (case/phone normalisation, inactive included), create warning, concurrency of numbering, prefix per org, advanced search filters, minor rule, cache invalidation after an appointment change.
- **SC-002**: Migration in place (existing numbers untouched; counter seeded from the current max), no drift.
- **SC-003**: Client tests: profile alerts/timeline/filter/quick action, registration duplicate warning + proceed, list filters + pagination, Arabic.
