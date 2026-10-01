# Specification Quality Checklist: Billing and Payments

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-10-01
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs)
- [x] Focused on user value and business needs
- [x] Written for non-technical stakeholders
- [x] All mandatory sections completed

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] Success criteria are technology-agnostic (no implementation details)
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified
- [x] Scope is clearly bounded
- [x] Dependencies and assumptions identified

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification

## Notes

- Number formats (`INV-YYYY-00001`, `PAY-00001`, `CN-YYYY-00001`) come from MVP §12 rule 9 and are user-visible, so
  they stay in the spec.
- Open choices with defaults in *Assumptions*, for `/speckit-clarify`: consultation charge per clinic or per doctor,
  follow-up price, VAT exemptions, automatic drafts on visit completion, how the insurer share is billed.
- Clarify session 2026-10-01: consultation fee per doctor, follow-up free by default with a fee in the settings
  (Owner/Admin), VAT with citizen exemption, automatic draft on visit completion with one split invoice; all items
  still pass. Ready for the MVP v1.17 amendment and `/speckit-plan`.
