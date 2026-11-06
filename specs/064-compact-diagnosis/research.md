# Design decisions — 064

## Company agreement

- Decision: use existing `discount` coverage and recorded `discount_pct`.
- Evidence: owner «اتفاق خصم للشركة» (2026-11-03), `client/src/api/coverage.ts`, MVP §7 rule 13.
- Rationale: there is no distinct payer or contract in the clarified request. Do not invent a fourth file type or
  assume every discount belongs to a company. Separate identification of a company would require further scope.
- Alternative rejected: corporate subscription/payer and new billing semantics.

## Patient image

- Decision: use existing authorized patient read with Patients Read, then `ImageAvatar` with its existing gender
  fallback. Without that permission, use the visit-authorized identity/gender only.
- Rationale: `EncounterPatient` has no photo URL. Existing patient API and image loader already provide the photo
  without expanding the encounter DTO or weakening authorization.
- Alternative rejected: server DTO expansion or public image URL, neither needed for this display change.

## Coverage and invoice

- Decision: show current recorded file coverage separately from consultation/follow-up category; retain the invoice's
  explicit cash/coverage route and status where they already appear. An unsuccessful read remains unavailable/error.
- Rationale: an insurance patient may deliberately be billed as cash (§12 rule 16). Current coverage alone does not
  prove how any particular invoice was billed. No inference from procedure discount totals.
- Alternative rejected: calculating a financial type from the visit's service prices or invoice presence.

## Compact layout

- Decision: consolidate identity/appointment/intake duplication while retaining clinical alerts and running courses;
  one intake editor, three consultation columns on desktop, notes in the following row, mobile stacked.
- Rationale: matches the owner's requested reading order with existing clinical controls and draft ownership.
- Alternative rejected: merely hiding the strip, which would lose clinical alerts and medication-course context.

## Verification prerequisites

- Decision: write targeted regression tests, then observe red in the permitted window before changing application code.
- Rationale: AGENTS.md §§3–4 require both the owner's memory window and observed test-first work.
- Alternative rejected: unverified application edits followed by a claimed or inferred red run.
