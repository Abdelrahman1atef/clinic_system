# UI contracts (015)

Every control uses the kit (`components/ui`), token utilities and logical properties; every string is keyed in `en`
and `ar`. "Shown to" is the client mirror of the server rule (`hooks/usePermissions.ts`); the API re-checks it.

## Kit

| Component | Change | Contract |
|---|---|---|
| `Toast` (`ui/Toast.tsx`) | `show({ …, action?: { label, onClick } })` | Renders a kit `Button` (variant ghost/link) after the message; keyboard reachable; clicking it runs `onClick` and dismisses; clicking the toast body still dismisses without running it. Gallery entry. |
| `styles/effects.css` | `.cal-unavailable` | Hatched shading from token colours (`--color-border`, `--color-surface-subtle`) for unavailable calendar time; `tokens.test.ts` stays green. |

## Appointments (§8, US1–US2)

| Where | Element | Shown to / when | Behaviour |
|---|---|---|---|
| `BookAppointmentDialog` | *Next available* button beside the date | provider chosen | `GET /appointments/next-available` from the chosen date; sets date + selects the slot; none → inline `Alert` "No free slot in the next 60 days". Busy state disables it. |
| `PatientPicker` | *New patient* entry under results and in the "No patients found" state | `onCreateNew` given (booking dialog passes it when `can('patients','create')`) | Opens `QuickPatientDialog` with the query as a start. |
| `QuickPatientDialog` (new, `components/patients/`) | Modal: first name, last name, phone, gender (`SegmentedControl`), date of birth; duplicate warning with *Use this patient* | — | Submit → `POST /patients` (booking branch) → `onCreated(patient)`; *Use this patient* → `onCreated(match)`; field errors via `useFieldErrors`; rendered outside the booking `<form>`. |
| `CalendarGrid` | Shaded cells, holiday name in header, all-provider/room columns | always | Unavailable = not inside the column's availability or past; shaded cells are not buttons. Available cells: click → book (provider/room + date + time). |
| `CalendarGrid` | Draggable blocks, drop targets | status scheduled/confirmed, `can('appointments','update')`, scope own → own blocks and own column only | Drag → drop on an available cell of another time/provider/room/day → `RescheduleConfirmDialog`. Drop elsewhere → nothing. While saving the block is not draggable. |
| `RescheduleConfirmDialog` (new, `components/appointments/`) | Old → new date, time, provider, room; optional reason; *Reschedule* / *Cancel* | — | `POST /appointments/:id/reschedule`; success toast `appointments.rescheduled { number }` + reload; refusal → `Alert` with the server's reason, calendar unchanged. |
| `Waitlist` page | Row *Book* | status waiting/contacted, `can('appointments','create') && can('appointments','update')` | Opens `BookAppointmentDialog` in place with patient, provider, preferred date and `waitlistId`; on booked → toast + list reload (entry shows *Booked · APT-…*). |
| `Waitlist` page | Booked row shows the appointment number | entry has `appointment` | Text + date/time. |

## Dental chart (§10, §11, §16, US3)

| Where | Element | Shown to / when | Behaviour |
|---|---|---|---|
| `SelectionCard` | Status `SegmentedControl` (*Set status*) | ≥ 2 teeth, `can('dental_chart','write')` | `POST …/teeth/status/bulk`; toast "{count} teeth set to {status}"; chart refreshes in place; selection kept; refusal → toast with reason. |
| `ToothPanel` conditions table | *Treat* per active/monitoring condition | `onTreat` given (encounter modal, visit in progress, `can('encounters','update') && can('dental_chart','write')`) | `onTreat(condition, tooth)` → chart modal closes, `ProcedureDialog` opens with `initialTooth { tooth_number, surfaces, kind: kindForCondition(condition), resolves_condition_ids: [id] }`. |
| `ToothPanel` | *Plan procedure* | single tooth, `allowPlan && can('treatment_plans','write')` | Opens `PlanTeethDialog` with `[tooth]`. |
| `Odontogram` | `markedTeeth` marker (`data-marker="docs"`), legend "Has X-rays or photos" | `can('documents','read')` and counts loaded | Small glyph at the crown's lower-left offset; tooltip includes the count. |
| `ToothPanel` | `ToothDocumentsCard` first | tooth is marked | Otherwise stays where it is. |
| `ProcedureDialog` | `initialTooth` prop | — | Pre-fills tooth, surfaces, kind and ticks the resolves checkboxes; the user can change everything; choosing a service may change the kind (existing). |

## Plans and documents (§11, §16, US4)

| Where | Element | Shown to / when | Behaviour |
|---|---|---|---|
| `AcceptPlanDialog` | Method as `SegmentedControl` (Verbal / Signed); file picker when Signed | picker: `can('documents','upload')` | Confirm: upload (consent form) → accept with the id; upload error → `Alert`, nothing accepted; accept refused → `Alert` + *Retry* reusing the uploaded id. No file → accept as today. |
| `TreatmentPlan` page | *Signed form* link in the acceptance details | plan has `acknowledgment_document_id`, `can('documents','read')` | Opens `DocumentViewer` for that document (not found → "not available"). |
| `PatientDocumentsSection` rows | *Archive* / *Restore* | `canArchive(doc)` | Archive at once → toast "{name} archived" with *Undo* (10 s) → restore; Restore on archived rows (when *Show archived* is on). |
| `DocumentViewer` | *Archive* without the inline confirmation | `canArchive(doc)` | Same toast with *Undo*. |

## Branch settings (§5, US5) — `pages/AdminBranchSettings.tsx`

| Element | Shown to / when | Behaviour |
|---|---|---|
| Range pill click → *Edit range* dialog (start, end, break) with *Apply to every day with this range* checkbox | `can('branches','write')`; checkbox only when another day has an identical range | `PUT /working-hours/:id` (+ `apply_to_matching`); success toast; list reloads. |
| Per-day *Copy to…* → dialog with day chips (other days) showing each day's current ranges | day has ≥ 1 range | `POST …/working-hours/copy`; list replaced with the response. |
| Holiday dialog *To* date (optional) | — | With *To*: `POST …/holidays/range`; clash → field error naming the dates. *Save and add another* (014) still works. |
| *Copy holidays from…* → dialog with a branch `Select` (other branches) | ≥ 2 branches | `POST …/holidays/copy`; toast "{created} copied, {skipped} skipped". |

## Accounts (§6, US6)

| Where | Behaviour |
|---|---|
| `ResetPassword` page | Success with a session → `login(result, result.user)` → `/dashboard` with toast "Password changed — you're signed in"; `null` → sign-in page with today's notice. (Amended 2026-11-06, DOC-02: a challenge result goes to `/factor-setup` or the sign-in challenge step, and the call is `login(result)`; `client/src/pages/ResetPassword.tsx:39-47`.) |
| `AdminRoles` new-role dialog | *Copy permissions from* `Select` (empty = none) listing the organisation's roles; after create, the new role's pill is selected and its matrix shows the copied grants. |
