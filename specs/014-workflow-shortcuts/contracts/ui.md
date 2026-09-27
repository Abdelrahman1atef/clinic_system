# UI Contract — 014 Workflow Shortcuts

Per screen: what appears, who sees it, and the step count it serves. "can(x)" = the §20 grant in the login payload;
the server still enforces every action. All new text in `en` and `ar`; every control token-styled and mirrored.

## Kit (`components/ui`)

| Component | Contract |
|---|---|
| `SegmentedControl` | Props `name`, `label?`, `options: {value,label,icon?}[]`, `value: string \| null`, `onChange(v)`, `allowDeselect?`, `wrap?`, `disabled?`, `hint?`, `error?`, `size?`. `role=radiogroup` + `role=radio` buttons (`aria-checked`), roving tab stop, Arrow/Home/End (RTL-aware), click selected + `allowDeselect` → `null`. In gallery. |
| `Chip` | Toggle (`pressed` → `aria-pressed`) or action chip (no `pressed`). Sizes sm/md. In gallery. |
| `FileTrigger` | Button that opens the native file picker (`accept`, `multiple`) and calls `onFiles(File[])`. The only file input besides `FilePicker`. In gallery. |

## Shell and patients

| Screen | Change | Visible to | Steps |
|---|---|---|---|
| `TopHeader` | `HeaderPatientSearch` at the start side: type ≥ 2 chars → up to 10 results (name, number, phone, no-show badge); ↑/↓, Enter, Esc; pick → profile | can(patients:read) | S002-1, S008-4: 4 → 2 |
| `PatientProfile` | Sticky `ProfileSectionBar` (Overview · Timeline · Plans · Chart · Documents, gated like the sections); StatCards off the first row (*Last visit* into the info card, billing placeholders to a card at the end); *Upload document* quick action (`FileTrigger`) | sections: their read grants; upload: can(documents:upload) | S008-9: 2 → 1; S012-1 |
| `PatientProfile` timeline | Type filter = `SegmentedControl wrap` (*All* + types) | as today | S008-7: 2 → 1 |
| `Dashboard` | *New patient* action → `/patients/new` | can(patients:create) | S002-3: 6 → 5 |
| `PatientForm` | Gender = `SegmentedControl` (Male/Female/Other, none preselected, deselectable) | — | S001-2: 2 → 1 |
| `AddPatient` | *Register and book* (second submit) → create, then `/appointments` with `{ bookPatient }`; each duplicate match: *Book for this patient* (same tab, same state) | can(appointments:create) | S008-1: 11 → 8; S008-3: 3 → 1 |
| `PatientsList` | Gender and status apply on change | as today | S008-8: 3 → 2 |
| Every form | First invalid field focused and scrolled into view after field errors | — | S001-1: 6 → 5 |

## Sign-in

| Screen | Change | Steps |
|---|---|---|
| `Login` | `autoComplete` username/current-password; email pre-filled from a session expiry; after sign-in → `returnTo` / `state.from` / dashboard; *Forgot your password?* carries the email in router state | S005-1: 3 → 2; S005-2: 7 → 2; S005-3a |
| `ForgotPassword` | Email initialised from router state; `autoComplete="username"` | S005-3a: 11 → 9 |
| `ResetPassword` | `autoComplete="new-password"` on both fields; *Request a new link* → `/forgot-password` in the invalid-link alert and under a refused-token banner | S005-4: 4 → 3 |

## Administration

| Screen | Change | Visible to | Steps |
|---|---|---|---|
| `AdminUsers` (create) | *Provider* = `Toggle`; ticking *Doctor* turns it on (unless toggled by hand) | can(users:write) | S003-1: 9 → 7 |
| `AdminRoles` | Role pills (`SegmentedControl wrap`, unsaved marker kept); new-role slug follows the name until edited | can(roles:read)/(roles:write) | S003-2: 4 → 3; S003-3a: 13 → 12 |
| `AdminBranchSettings` | Branch rows select the managed branch (click/Enter, *Managing* badge), selector card removed, card titles name the branch; room dialog *Save and add another* (name/code advanced); holiday dialog *Save and add another* | can(branches:read)/(branches:write) | S006-6: 3 → 1; S006-5: 20 → 8; S006-4a: 49 → 39 |
| `ProviderScheduleDialog` | Branch hours loaded; closed days show *Closed*; new range = the day's branch hours; *Copy to other open days* (chooser, all preselected, replaces in the form) | as today (self or users:write) | S007-9: 23 → 8 |

## Appointments

| Screen | Change | Visible to | Steps |
|---|---|---|---|
| `CalendarGrid` / `Appointments` | *Check in* on today's Scheduled/Confirmed blocks | can(appointments:update) (own scope: own blocks) | S007-4: 3 → 1 |
| `BookAppointmentDialog` | Type preset Follow-up for returning patients (else New), source preset from the user's last source; `initial.type/source` win; *Add to waitlist* (no-slots/holiday states + footer) | can(appointments:create) | S007-1a: 12 → 10; S007-7: 12 → 4 |
| `WaitlistEntryDialog` (extracted) | Pre-filled patient, doctor, preferred date | can(appointments:create) | S007-7 |
| `AppointmentDialog` | Patient number, allergy/condition/medication alerts, *Open profile* link | alerts: all; link: can(patients:read) | S008-5: 5 → 1 |

## Visits

| Screen | Change | Visible to | Steps |
|---|---|---|---|
| `Encounters` | *Today* and *In progress* chips (on by default for providers) | as today | S009-8: 6 → 2 |
| `Encounter` header | Sticky; *Complete visit* (provider, open visit, confirmation kept); *Attach document* (`FileTrigger`) | Complete: provider; Attach: can(documents:upload), visit not cancelled | S009-5: 3 → 2; S012-10: 11 → 7 |
| `DiagnosisDialog` | Type = 2-option control; Primary when the visit has no active primary | can(encounters:update) | S009-3: 5 → 3 |
| `ProcedureDialog` | *Save and add another* (create); `initialPlannedItem` pre-fill | can(encounters:update) | S009-4: 14 → 11 |
| Follow-up card | Chips +1 week, +2 weeks, +1 month, +6 months | can(encounters:update) | S009-7: 5 → 4 |
| `EncounterPlansCard` | Open items of linkable plans with *Record* → pre-filled, linked procedure form | visit open + can(encounters:update) + can(treatment_plans:write) | S011-3: 4 → 2 |

## Dental chart

| Screen | Change | Visible to | Steps |
|---|---|---|---|
| `ToothPanel` | Status = `SegmentedControl` that saves on click (toast; refusal restores + reason); notes keep their own save | write: can(dental_chart:write); readers: disabled | S010-2a: 17 → 9 |
| `ConditionDialog` | Severity = `SegmentedControl` | can(dental_chart:write) | S010-1: 8 → 7 |
| `DentalChartSection` | Selection card scrolled into view after a region filter; notation and work view from the user's preferences | as today | S010-4: 7 → 6 |
| `PlanTeethDialog` | Only draft plan + its last phase preselected | can(treatment_plans:write) | S011-5: 10 → 6 |

## Treatment plans

| Screen | Change | Visible to | Steps |
|---|---|---|---|
| `PlanFormDialog` (create) | Plan created with *Phase 1* | can(treatment_plans:write) | S011-1 |
| `TreatmentPlan` | Inline *Add phase* row after the phases; `PlannedProcedureDialog` *Save and add another* | as the existing add actions | S011-1: 34 → 28 |

## Documents

| Screen | Change | Visible to | Steps |
|---|---|---|---|
| `PatientDocumentsSection` | Row actions *Download* and *Edit* | Download: can(documents:read); Edit: viewer's rule | S012-4: 4 → 2; S012-7: 8 → 5 |
| `DocumentViewer` | *Previous* / *Next* + ←/→ over the list page it was opened from | as today | S012-5: 11 → 7 |
| `DocumentUploadDialog` | `initialFiles`; category chips; today's only in-progress visit preselected | as today | S012-1: 11 → 7; S012-2: 12 → 7 |
| `TeethPicker` | Shift-click range | — | S012-1 |
| `ToothDocumentsCard` | Documents listed above the upload button; upload opens the picker directly | can(documents:upload) | S012-13: 8 → 6 |
