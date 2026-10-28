# Implementation Plan: Registration Polish (gender figure, birth date, waiting-list label)

**Branch**: `048-registration-polish` | **Date**: 2026-10-28 | **Spec**: [spec.md](./spec.md) | **MVP**: v1.46 (§7 rows,
rules 12, 15; §8 rule 18; §21 Patient 6–7 — [mvp-amendment.md](./mvp-amendment.md)). Lines: `clinic_system-047` @ `ce8f70d`.

## Summary
The kit's man/woman figures become an export (gender buttons; via `ImageAvatar` / `PhotoPicker` the default patient
picture). Birth dates get `max` = today and a pre-send check; the server compares with the organisation's day, not UTC
midnight (create, update, import). An Arabic label pass. No migration, route, permission or dependency.

## Technical Context
TypeScript; Node 24 / Express 5 / Prisma 5; React 19 / Vite 8; `packages/ui`. Tests: Jest + Supertest, Vitest + RTL.
Data: none new (reads `organizations.timezone`, schema :474). Constraints: kit and tokens only, en + ar, dates through
`shared/time.ts` (AGENTS.md §5 *Time*). Size: about 45 files — ≈150 source lines, ≈260 test lines, ≈40 locale values,
≈80 doc lines.

## Constitution Check
| Gate | Status |
|---|---|
| I/II — §7 rule 12 amended (v1.46) before code, names unchanged; phases.md Phase 6 item *Registration polish* | ✅ |
| III — one new key `add_patient.dob_future` (en + ar); the label changes are Arabic values only | ✅ |
| IV — `PersonFigure` added to `packages/ui` and the gallery; `SegmentedOption.icon` exists (`SegmentedControl.tsx:8,147`) | ✅ |
| V/VI — refusals through `validationError`; the time zone read in a repository; the rule in `patient.rules.ts`; no migration | ✅ |
| VII/VIII — no new route (create/update audited as before); time zone looked up by `organization_id`, nothing cached | ✅ |
| IX — rules, rows, clinic-day service, locale guards, kit, forms and cards tested first | ✅ |
| 1.2–1.4 — no migration, public route, logging, RLS or entitlement change; Complexity Tracking: none | ✅ |

## Design and files

### Kit — `packages/ui`
- `src/Avatar.tsx:14-27,64`: `PersonMale` / `PersonFemale` → exported `PersonFigure({ gender: 'male' | 'female',
  className })` (`aria-hidden`, `currentColor`); `Avatar` uses it for male / female, initials otherwise.
  `src/index.ts:24` exports it.

### Client — `client/src`
- `components/patients/gender.tsx` (new): `GENDERS` + `genderOptions(t)` → `{ value, label: t('add_patient.<g>'), icon:
  <PersonFigure gender={g} className="h-5 w-5" /> }`. It replaces the local `GENDERS` (`PatientForm.tsx:51`,
  `QuickPatientDialog.tsx:19`).
- `components/patients/form-values.ts`: `isAfterToday(value, today = localToday())` (a `YYYY-MM-DD` string compare).
- `components/patients/PatientForm.tsx`: `:139-148` `max={localToday()}`; `run` (`:85-95`) refuses a future date before
  any request — `setFromError(new ApiError(400, t('errors.validation_failed'), { date_of_birth:
  t('add_patient.dob_future') }))` (as `ProcedureDialog.tsx:292`); `:159` `genderOptions(t)`; `:179-186` `PhotoPicker
  gender={values.gender || null}`.
- `components/patients/QuickPatientDialog.tsx`: `:127` `max` + the same check in `submit` (`:74-86`); `:128-136`
  `required`, no `allowDeselect`, `genderOptions(t)`.
- `components/ImageAvatar.tsx:4`: `Omit<AvatarProps, 'src'>` keeps `gender`; docblock → v1.46 §7 rule 12.
  `components/PhotoPicker.tsx:20-35,57-62`: prop `gender?: string | null` → `ImageAvatar`.
- `gender={patient.gender}` at `patients/hub/PatientHubHeader.tsx:283,309`, `patients/PatientCard.tsx:42`,
  `patients/PatientSearchBox.tsx:204`, `layout/HeaderPatientSearch.tsx:132` (search answers are full serialised rows —
  `patient.repository.ts:91-99`, `patient.service.ts:39-55`).
- `pages/dev/Gallery.tsx:69-75`: `'PersonFigure'` in `COMPONENTS` with its own section; gender examples under *Avatar*.
- `public/locales/{en,ar}/translation.json` `add_patient.dob_future`: "Date of birth cannot be after today" /
  «لا يمكن أن يكون تاريخ الميلاد بعد اليوم».
- `public/locales/{en,ar}/help.json:74` `topics.register_patient.steps[1]`: "Fill in the name, phone number, date of
  birth (today or earlier) and gender — until a photo is added, the man or woman figure is the patient's picture." /
  «أدخل الاسم ورقم الهاتف وتاريخ الميلاد (اليوم أو قبله) والجنس — وإلى أن تُضاف صورة يظهر رسم الرجل أو المرأة صورةً للمريض.»

### Server — `server/src`
- `modules/patient/patient.rules.ts:87-96` `checkDateOfBirth(value, field, required, today: string)`: `today` (the
  clinic's `YYYY-MM-DD`) is required; `isoDate(date) > today` → `validation.future_date` (`shared/time.ts:39`).
- `modules/patient/patient.validator.ts:13-23,79`: `Date.now()` → a coarse `notAfterUtcTomorrow`
  (`isoDate(new Date(v)) <= addDays(isoDate(new Date()), 1)`). Its comment says why: operating countries are UTC+2…+4
  (`shared/operating-countries.ts`) and the exact check is the service's.
- `modules/patient/patient.coverage.service.ts:67-69`: `organizationToday(organization_id, now = new Date())` uses
  `dateInZone(now, tz)`.
- `modules/patient/patient.service.ts`: `assertBirthDateNotAfterToday(data, organization_id, now)` =
  `rules.checkDateOfBirth(v, 'date_of_birth', false, await organizationToday(org, now))` → `validationError([{ field,
  key }])` (as `data-request.service.ts:149`), run in `createPatient` (`:150`, before `nextPatientNumber`) and
  `updatePatient` (`:197`, after the lookup). Both gain a trailing `now = new Date()`; callers (controller `:19,55`,
  `cli/demo-clinic.ts:443,464`, `cli/demo/showcase.ts:190`) are unchanged.
- `modules/patient-import/patient-import.repository.ts:111-112`: `findBranchOfOrg` also selects
  `organization.timezone`.
- `modules/patient-import/patient-import.rows.ts:104-107,155,159`: `RowCheckOptions.today`, passed to both checks.
- `modules/patient-import/patient-import.service.ts:131,148,174`: `today = dateInZone(new Date(), tz)` once per preview.

### Arabic labels (D4) — English untouched; re-grep both `ar` files first (046/047 may add strings)
**Client** `client/public/locales/ar/translation.json`. Rule: «قبل غرفة الانتظار» → «قبل الدخول إلى قائمة الانتظار»,
otherwise «غرفة الانتظار» → «قائمة الانتظار».

| Keys (line) | New Arabic |
|---|---|
| `dashboard.waiting_list.title` (137), `topbar.queue` (3735), `waiting.table_label` (5924) | «قائمة الانتظار» |
| `dashboard.waiting_list.refresh_failed` (140), `waiting.view_label` (5919) | «تعذّر تحديث قائمة الانتظار. …» / «طريقة عرض قائمة الانتظار» |
| `patient_profile.walk_in_checkin.done_awaiting` / `.collect_required` (350, 355) | «… قبل الدخول إلى قائمة الانتظار …» |
| `appointments.admit_unpaid.hint` (478), `encounter.services.invoice_on_complete` (1448) | «… إلى / من قائمة الانتظار …» |
| `branch_settings.calls.intro`, `.hints.table`, `.hints.sound` (1046, 1053, 1054) | «… من / جدول / شاشات قائمة الانتظار …» |
| `topbar.queue_title` (3736); `billingSettings.checkin_payment_required` (4395) | «قائمة انتظار اليوم»; «الدفع قبل الدخول إلى قائمة الانتظار» |

**Server** `server/src/config/locales/ar/translation.json`:

| Keys (line) | New Arabic |
|---|---|
| `messages.appointment_awaiting_payment` (380), `fields.checkin_payment_required` (811), `appointment.payment_required` (898) | «… قبل الدخول إلى قائمة الانتظار …» |
| `appointment.admitted_paid`, `.not_callable` (899, 900), `encounter.walk_in_payment_required` (954) | «… إلى / في / من قائمة الانتظار …» |
| `errors.waitlist_not_found`, `_not_bookable` (85, 86); `messages.waitlist_added`, `_updated`, `_removed` (389–391) | «… قائمة انتظار الحجز …» |

Unchanged: «صالة الانتظار» (ar :1050, 1055, 5962, 5967), `admin/public/locales/ar/translation.json:1673` (a job queue).
`client/src/test/pages/AdminBillingSettings.test.tsx:164` follows the new checkbox name.

## Tests first (each seen red before the change)
- **Server**:
  - `tests/patients/rules.test.ts:71-77` and `tests/patient-imports/rows.unit.test.ts:73` (date of birth and
    registration date), `today: '2099-01-01'`: that date is accepted, '2099-01-02' refused;
  - new `tests/patients/birth-date-clinic-day.test.ts` (Asia/Riyadh, `now` = 2026-10-27T21:30Z): create / update accept
    2026-10-28, refuse 2026-10-29; the route refuses Riyadh's tomorrow; another organisation's time zone is not used;
  - new `tests/locales/waiting-terms.test.ts`: no «غرفة الانتظار» in `ar`; the 5 waitlist values say «قائمة انتظار الحجز».
- **Kit**: `packages/ui/test/AvatarGender.test.tsx` covers `PersonFigure` (`aria-hidden` svg, both genders).
- **Client**:
  - `test/components/ImageAvatar.test.tsx`: figure with `gender`, while loading too; initials without;
  - new `test/components/patients/PatientForm.registration.test.tsx`: radio "Male" holds an svg and keeps its name (en,
    ar); the photo box follows the gender; `max` = `localToday()`; a future date sends nothing;
  - `test/components/patients/QuickPatientDialog.test.tsx`: the same, plus Gender required and not deselectable;
  - the figure without a photo in `hub/PatientHubHeader.people.test.tsx`, `PreVisitPanel.test.tsx`,
    `layout/HeaderPatientSearch.test.tsx` and `PatientSearchBox.filters.test.tsx`;
  - new `test/locales.waiting-terms.test.ts` (no «غرفة الانتظار»; `topbar.queue`, `waitlist.title` values).

## Gate (AGENTS.md §3)
Server, client, admin and `packages/ui` rows (server folders `patients`, `patient-imports`, `locales`, `architecture`, one
file per process; client 4 shards + `build:check`). Numbers go in `specs/048-registration-polish/quickstart.md` and the
status-report row; then an Arabic browser walk of the reception screens, or "not checked in a browser".
