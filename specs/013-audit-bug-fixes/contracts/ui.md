# UI Contract: Audit Bug Fixes (013)

These are the client surfaces this feature adds or changes, plus the shared pieces other features (014/015) will
build on. Visibility rules are cosmetic, because the API enforces §20. All text goes through `t()` in `en` and
`ar`, and pages use only `components/ui` primitives (constitution IV).

## New shared pieces

| Piece | Path | Contract |
|---|---|---|
| Crash screen | `components/ErrorBoundary.tsx` → `CrashScreen({ error })`, `RouteCrashScreen` | Shows the translated message plus a collapsed *Technical details* holding `error.message`. Uses tokens only. The route `errorElement` and the class boundary both render it. |
| Data router | `App.tsx` | `createBrowserRouter([{ path: '*', element: <AppRoutes/>, errorElement: <RouteCrashScreen/> }])`. Tests use `createMemoryRouter` of the same shape (`test/render.tsx`). |
| Unsaved-changes guard | `hooks/useUnsavedChangesGuard.ts(when, bypassRef?)` + `components/UnsavedChangesPrompt.tsx({ when, bypassRef?, title?, message? })` | While `when` is true, `beforeunload` is prevented and in-app navigation to another path is blocked. The prompt offers **Stay** (reset) and **Leave** (proceed). `/login` is never blocked. |
| Toast top layer | `components/ui/topLayer.ts` (`pushLayer`, `useTopLayerHost`), used by `Modal` and `ToastProvider` | While a `Modal` is open, the toast region is portalled into it, so toasts appear above the backdrop and can be clicked. |
| `ApiError.details` | `api/client.ts` | A non-array `error` body is kept as `details` (e.g. `{ encounter_id }`). |
| Permissions | `hooks/usePermissions.ts` | New returns: `isProvider`, `isApprover` (owner/admin), `canFully(resource, action)` (`scopes[key] === 'all'`, falling back to owner/admin when a stored session has no scopes). |
| Local date | `utils/date.ts` | `localToday(now?)`: YYYY-MM-DD on the device clock. `addDays(date, n)`. |
| Tooth notation | `components/dental/teeth.ts` (`parseToothLabel`, `toothNameParts`, `defaultChartType`), `hooks/useToothLabelMode.ts`, `components/dental/ToothNumberInput.tsx` | Typed teeth are read in the chart's mode. `ToothNumberInput({ value, onChange(n, invalid), name, label, error })` shows the resolved tooth name. The mode syncs across components and tabs. |
| Documents refresh | `components/documents/DocumentsRefresh.tsx` | `{ version, bump }` context. Falls back to a local counter when there is no provider. |
| Patient picker | `components/patients/PatientPicker.tsx({ value, onChange, label, onError? })` | Search → listbox → selected chip with *Change*. Used by the booking dialog, Waitlist, the appointment list filter and the plans list filter. |
| Patient form | `components/patients/PatientForm.tsx` + `EMPTY_PATIENT_FORM`, `toFormValues`, `changedFields` | Shared by Add and Edit patient. Gender starts empty ("Not specified"). (Amended 2026-11-06, DOC-02: gender is now required to register - MVP v1.14, 026 D21; `PatientForm.tsx:42`.) |
| Language toggle | `layout/LanguageToggle.tsx` | Used by `TopHeader` and `AuthLayout`. |
| Visit start helper | `components/encounters/startVisit.ts` → `startVisitFromAppointment(id)` | Returns the new visit's id, or the existing one on a 409. |
| Appointment transitions | `api/appointments.ts` `APPOINTMENT_TRANSITIONS`, `canTransition(from, to)` | Mirrors the server v1.5 table. |

## Changed surfaces (by audit ID)

| ID | Surface | Behaviour after 013 |
|---|---|---|
| B001-1/3 | Crash screen | Translated message, collapsed details, token classes. |
| B001-2 | Add patient | No gender preset. *Not specified* is a real, selectable option. (Amended 2026-11-06, DOC-02: superseded - the preset stays off but a gender must be chosen, MVP v1.14 / 026 D21.) |
| B002-1 | Sign-in / forgot / reset | Language toggle in the card, top end. |
| B003-1 | Roles & permissions | Unsaved edits are kept per role, and the option reads "Name (unsaved)" with an *Unsaved changes* badge. *Save* (or *Save all changes*) saves every dirty role. *Discard* drops the current role's edits. There is a leave guard. |
| B004-1/2/3 | Audit log | Description column. Row actions *History* and *User history*. Filters apply on change and live in the URL (no Apply button). The history banner has *Show all entries*. |
| B005-1 | Sidebar | *Sign out of all devices* control, then a confirmation modal. |
| B006-1 | Branch settings delete confirm | Stays open on failure with the reason. |
| B006-2 | Holidays table | Upcoming first by next occurrence, then past holidays, most recent first. |
| B006-3 | Rooms table | *Show inactive* checkbox. Inactive rows show *Reactivate* instead of delete. |
| B006-4 | Branch dialog | The main-branch box is disabled and shows a hint when editing the main branch. |
| B006-5 | Branch selector | Arabic names in Arabic. |
| B007-1 | Booking dialog | A doctor is always really selected once the list loads, and its slots load. |
| B007-2 | Appointment dialog | Buttons follow `canTransition`. *Check in* is available on Scheduled. |
| B007-3 | Appointments | View *List*: filters from/to, doctor (hidden for doctors), room, status and patient; table; pagination; rows open the dialog. |
| B007-4 | Appointments header | *My schedule* for providers opens their schedule dialog. |
| B007-5 | Appointments | Router state `{ bookPatient, date, providerId }` opens the booking on that date and doctor. |
| B007-6 | Calendar / booking | `localToday()`. |
| B008-1 | Patient searches | Any phone format finds the patient (server). |
| B008-2 | Profile + `patients/:id/edit` | *Edit patient* (patients:update) opens the pre-filled form. Only changed fields are sent. |
| B008-3 | Add patient duplicate warning | A status badge for non-active matches. |
| B008-4 | Patients list | Initial filter *Active*. *All* sends `status=all`. |
| B008-5 | Profile alerts | Icons shown (`Alert` `icon` prop). |
| B009-1 | Visit page | Unsaved notes and follow-up survive other saves, and are saved by *Complete visit* and *Book follow-up*. The leave guard applies. The language switch no longer reloads the page. |
| B009-2 | Visit page | *Reopen* only with `canFully('encounters','update')`. |
| B009-3 | Visit page | Saving diagnoses or procedures updates rows in place, with no skeleton. |
| B009-4 | Appointment dialog | *Start visit* opens the existing visit on a 409. |
| B009-5 | Procedure dialog | *Cancel procedure* with confirmation inside the modal. Cancelled rows are muted, and the visit total excludes them. |
| B009-6 | Dialog / profile / visit | *Start visit*, *Walk-in visit* and *Complete visit* are shown only to providers. |
| B009-7 | Profile quick actions | "Checked in 10:30 · Dr X" + *Start visit* when such an appointment exists today for this provider. *New encounter* is renamed *Walk-in visit*. |
| B009-8 | Appointment dialog / visit | A provider sees only *Start visit* (not *Start*). A follow-up save shows a toast. |
| B010-1 | Procedure + planned-procedure dialogs | `ToothNumberInput` in the chart's notation, with the resolved tooth name. |
| B010-2 | Dental chart | A single-tooth save keeps the selection and panel. Only bulk adds and plan-teeth saves clear it. |
| B010-3 | Dental chart empty state | An Adult/Child select, preset by age, next to *Initialise*. |
| B010-4 | Tooth panel | A refused status change shows the server's reason. |
| B011-1 | Plan page rows | *Cancel item* (approvers, non-draft, open items) with confirmation. |
| B011-2 | Plan form (edit) | *Discount* field, disabled when prices are locked. Only changed fields are sent. |
| B011-3 | Plan page phases | *Move up* / *Move down*. Titles show the position. |
| B011-4 | Plans list / profile | Patient filter with a picker and a clear chip. *View all plans* on the profile section. |
| B011-5 | Plan page / item dialog | Content actions are hidden without content rights. The item dialog locks content fields and sends only changed fields. |
| B011-6 | Accept / Complete dialogs | *Accept plan*, *Mark completed*. |
| B012-1/5 | Upload dialog | Stays open on any failure. A toast plus close when all files succeed. *Retry failed* covers retryable rows only; the others show "Choose a different file". |
| B012-2 | Tooth documents card | Pre-linked to the in-progress visit. |
| B012-3 | Documents list | Type and Teeth columns. |
| B012-4 | Viewer | "Document archived" / "Document restored" toasts. |
| B012-6 | Documents list / viewer / picker | Teeth in the chart's notation. |
| B012-7 | Profile | List, timeline and tooth card refresh together. |
| K2 | Toasts | Visible above open dialogs. |
| K3 | Arabic locale | `periodontitis` = «التهاب دواعم السن». |
