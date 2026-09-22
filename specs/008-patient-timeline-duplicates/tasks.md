# Tasks: Patient Timeline, Duplicates and Numbering

## Phase 1: Setup
- [X] T001 Schema: `organizations.patient_number_prefix`, `SequenceCounter` model, patients indexes (branch_id+status, phone, GIN trigram) in `server/prisma/schema.prisma`
- [X] T002 Migration `20260922150000_patient_numbering` (pg_trgm, prefix column, counter table seeded from existing numbers, indexes); no drift
- [X] T003 [P] Server + client locale keys

## Phase 2: Foundational
- [X] T004 `patient.repository.ts`: `nextPatientNumber(orgId)`, `findDuplicates`, `advancedSearch`, `findAppointments`, org-scoped `findById`; `patient.timeline.ts` registry with appointment + audit sources
- [X] T005 `patient.service.ts`: numbering, duplicates on create, minor rule, timeline, balance placeholder, advanced search, caching + `invalidatePatient`; appointment service hooks invalidation
- [X] T006 `patient.validator.ts` + controller + routes for the new endpoints; `organization` validator accepts `patient_number_prefix`

## Phase 3: Tests
- [~] T007 `tests/patients/timeline-duplicates.test.ts` written and green (5 tests); auth-matrix contract extended — **full suite re-run pending**

## Phase 4: Client
- [ ] T008 `api/patients.ts` additions; `PatientProfile.tsx` (alerts, financial card, quick actions, filterable timeline); `AddPatient.tsx` (duplicate warning, emergency contact, lists, tags); `PatientsList.tsx` (filters + pagination); AdminOrg prefix field
- [ ] T009 Client tests (profile, add patient duplicate flow, list filters, Arabic)

## Phase 5: Polish
- [ ] T010 Deploy migration; suites/lint/builds; docs (`phases.md`, `specs/README.md`, constitution drift, `CLAUDE.md`, `docs/status-report.md`)
