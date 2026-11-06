# UI contract — 064

## Context cards

Patient card: heading, authorized photo/gender/initial fallback with accessible patient name, hub link, file number,
phone, age and gender. Visit card: date, provider, linked appointment, consultation/follow-up category and recorded
financial file coverage separately labelled. Existing visit actions retain the same handlers and permission checks.

Consolidate the extra strip's identity/appointment/vitals; retain all clinical alerts, incomplete marker, running
medication courses and read-only notice. Other screens using PatientStrip retain its existing default behavior.

## Policy details

Insurance-only button, available after an authorized successful coverage read. Read-only kit Modal, existing translated
title and labels, keyboard close/focus return, long identifiers wrapping or scrolling within the modal at mobile width.
Show recorded values and explicit expiry status; missing values have existing empty-value handling. No save action.

Cash/discount have no insurance-policy button. Unauthorized/loading/failure states never display a fabricated Cash value.

## Diagnosis

Below context: one compact intake card with all recorded values/units and existing record/edit action. Recorder/update
metadata and note stay available in accessible details. Keep the same page-owned intake state for the visit summary.

Desktop consultation row: Chief complaint | Signs and symptoms | Diagnosis. Next row: Notes, containing clinical and
examination fields, their suggestions and the existing Save notes. Mobile order follows the same document order.
Grid has `grid-cols-1` at base, `lg:grid-cols-3` for the consultation row, all cells `min-w-0`; notes span the row
or live outside that grid. No fixed widths that produce overflow.

All existing prescription/chart actions, finding permissions, section addresses and draft/stale-write guards remain.

## Existing APIs only

`GET /encounters/:id`, existing intake reads, and permitted `GET /patients/:id` and
`GET /patients/:id/coverage`; photo through the existing image API module. No new endpoint or write.
