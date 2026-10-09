# UI Contract: Pilot Readiness (026)

Kit components only (constitution IV); every string through `t()` with `en` + `ar` keys; logical utilities for RTL.
Click counts follow `docs/rules.md` §6a (counted from the screen where the user already is).

## Sessions

| Element | Behaviour | Clicks |
|---|---|---|
| App start | `AuthContext` status `restoring` → skeleton shell; one `POST /auth/refresh`; then the page or `/login` (with `returnPath`) | 0 |
| Reload / new tab | stays signed in (cookie) | 0 |
| Cookies blocked | after sign-in, `Alert` (warning) at the top: `auth.cookies_blocked` | 0 |
| User menu → *Change password* | `Modal` with `FormField` × 3 (current, new, confirm; show/hide), rule-7 hint, field errors from the server; success toast `auth.password_changed`, other devices signed out | 2 (menu, item) + typing + 1 save |
| Session revoked / reused | existing session-expired flow (014): sign-in page with the last e-mail and `auth.session_ended` | 0 |

## Connection states (`layout/ConnectionBanner.tsx`, in `AppShell` above the page)

| State | Shown | Text keys |
|---|---|---|
| Offline (`navigator.onLine` false) | `Alert` warning, sticky, until back online | `connection.offline` |
| Service restarting (502/503/504/no answer) | `Alert` info with spinner; reads retried 1–2–4–8–15 s; clears on the first success | `connection.restarting`; writes: toast `errors.service_unavailable` (dialog stays open, values kept) |
| 429 | toast `errors.too_many_attempts` with minutes (sign-in page: inline `Alert`) | |
| Unexpected error | toast `errors.unexpected_with_reference` (`{{reference}}`, formatted `XXXX-XXXX`) + support line `support.contact_line` when configured; a crash screen shows the same | |

## Help (`/help`, `/help/:topicId` — lazy, any signed-in user)

| Element | Behaviour | Clicks |
|---|---|---|
| Header *Help* button (`CircleHelp`, `aria-label` `help.open`, before the user menu) | opens `/help?from=<current path>` | **1** to the guide |
| Guide landing | `PageHeader` + search `Input`; the topic matching `from` first (`help.this_screen`); then *Your tasks* (topics whose `roles` intersect the user's roles), then *All tasks* collapsed | 0 |
| Topic page | title, summary, numbered steps (`Timeline`-style list), related topics, *Report a problem* card with the support contact | **2** to the current screen's topic (Help → topic) |
| Support contact | from the session `support`; WhatsApp as `https://wa.me/<digits>` link, phone `tel:`, e-mail `mailto:`; hidden when null | |

## Patient import (`/patients/import` — lazy, `RequirePermission patients:import`)

| Element | Behaviour | Clicks |
|---|---|---|
| Patients list header | `Button` *Import* (only with `patients:import`) next to the existing actions | **1** to the import page |
| Step 1 — *Choose file* | `Select` branch (default the user's branch; hidden when one branch); two `Button`s *Excel template* and *CSV template*; `FilePicker` (`.csv,.xlsx`, ≤ 5 MB) — reading starts on pick | 1 pick |
| Reading errors | `Alert` danger: `patient_import.not_utf8`, `.too_large`, `.too_many_rows`, `.missing_columns` (lists them), `.unreadable` | |
| Step 2 — *Preview* | `StatsGrid` (ready, incomplete, possible duplicates, refused, ignored columns); `SegmentedControl` Ready / Possible duplicates / Refused; `Table` + `Pagination` of the group; duplicate rows have a `Checkbox` *Import anyway* and the match (*Matches P-00012 by phone and name* — link opens the patient in a new tab); refused rows show reasons; *Download refused rows* (CSV) | 0 after the pick |
| Actions | *Import N patients* (primary; N = ready + ticked), *Discard* (secondary) | 1 |
| Step 3 — *Importing* | `Card` with the kit `ProgressBar` (new primitive; `created_count / total to create`), polling every 2 s; leaving the page is safe | 0 |
| Result | `Alert` success *N created, M skipped, K refused*; buttons *Open patients* (list filtered `import=<id>`) and *Import another file* | 1 |
| History | `Table` of imports (date, file, branch, status `Badge`, counts, by); row action *Undo* while allowed → confirm `Modal` (*Removes untouched patients; patients with activity are kept*) → result list of kept patients with reasons | 2 (Undo, Confirm) |

**Whole flow**: Patients → *Import* (1) → pick file (1) → *Import N patients* (1) = **3 clicks** + choosing the file;
fixing refused rows = *Download refused rows* (1) and re-upload.

## Incomplete patients

| Where | Element | Clicks |
|---|---|---|
| Patient hub header, `PatientStrip`, `PatientCard`, list row, `PatientPicker` option, booking dialog patient chip, `AppointmentDialog` | `Badge` warning *Incomplete* (`patients.incomplete`, tooltip lists the missing fields) | 0 |
| Hub header / `AppointmentDialog` (Patients Update holders) | *Complete details* link → `/patients/:id/edit?complete=1` (focus on the first missing field; missing fields highlighted, not required) | **1** |
| `PatientForm` (edit) | `date_of_birth` / `gender` required only on create, or on edit when the patient already had a value | |
| Profile | *Previous file number* shown in the identity details; editable in `PatientForm` | |

## Reports (025 screens, changed figures)

- Patients tab: an *Imported* figure and row group beside *Registrations* (all scope); tooltip `reports.imported_hint`.

## Maintenance page (served by the proxy, not React)

`deploy/maintenance/index.html`: self-contained (inline CSS allowed by its own CSP, Cairo from `/fonts/`), Arabic and
English side by side, "The system is being updated — this page reloads by itself" with a 15 s `<meta refresh>`.
