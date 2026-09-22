# Specification Quality Checklist: Visit / Encounter Management

**Created**: 2026-09-22 · **Feature**: [spec.md](../spec.md)

## Content Quality
- [x] No implementation details (entity fields, endpoints, enums and status codes are the product contract fixed by MVP spec §9/§18/§20/§21 — constitution I)
- [x] Focused on user value (a doctor runs a visit end to end; the record feeds every clinical and financial module)
- [x] Written for non-technical stakeholders
- [x] All mandatory sections completed

## Requirement Completeness
- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Requirements testable (FR-001…FR-010)
- [x] Success criteria measurable (test coverage lists, migration/seed outcome, 2-minute flow, single detail request)
- [x] Acceptance scenarios defined (26 across 4 stories)
- [x] Edge cases identified (cross-branch 404, patient mismatch, appointment changed under an open encounter, empty completion, concurrent completion, number concurrency, inactive patient, de-flagged provider, Arabic)
- [x] Scope bounded (dental chart 010, planned-procedure status 011, invoicing + service CRUD 013, documents 014 are explicitly deferred)
- [x] Dependencies and assumptions identified (optional `service_id` before 013, admin = full-scope `encounters:update`, literal `own` for assistants, fixed `ENC-` prefix, cancel-not-delete, follow-up = decision + booking shortcut)

## Feature Readiness
- [x] FRs have acceptance criteria · [x] primary flows covered · [x] measurable outcomes · [x] no leakage

## Notes
- Validation 2026-09-22: all items pass on the first iteration; ready for `/speckit-plan` (`/speckit-clarify` optional — the two judgement calls, optional `service_id` and reopen permission mapping, are recorded as assumptions).
