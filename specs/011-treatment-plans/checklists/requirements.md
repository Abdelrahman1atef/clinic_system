# Specification Quality Checklist: Treatment Plans

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-09-24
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

- The header's "Spec sections implemented" line cites the §11/§7 endpoint paths and field names (`dental_kind`, `treatment_plan_id`, `planned_procedure_id`) for traceability to the MVP spec (project convention, same as 001–010); requirements and success criteria describe behaviour, states, rules and drawing styles, not technology.
- Validation iteration 1 found three internal inconsistencies, fixed before sign-off: FR-008/FR-009 wording implied an *accepted* → *completed* jump (now: *in progress* first, both steps may happen in one change; the only out-of-machine step is FR-015's *completed* → *in progress* correction); FR-011 and the phase-removal edge case disagreed on removing phases outside draft (now: only empty phases, items are cancelled, never deleted).
- No clarification markers. Decisions with more than one reasonable reading are settled in Assumptions and worth confirming with `/speckit-clarify` (recommended for clinical modules):
  - "Admin approval" (rule 8) = change made by an Owner/Admin (as the 007 booking override), applied to presented plans as well as accepted ones.
  - Receptionist *summary* read = no per-item prices/discounts, no plan estimated total/discount; final total visible.
  - Amendment closure (FR-020): accepting an amendment cancels the original's open items and closes it as completed/cancelled.
  - A linked procedure's cancellation reopens the planned item and can move a completed plan back to *in progress* (FR-015).
  - Cancelled items excluded from the estimated total (rule 6).
