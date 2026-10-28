# G1: registration (gender, date of birth) and the "Waiting room" label (clinic feedback 2026-10-27)

Read-only design brief, written 2026-10-28 on `master` @ 1083624. No repo file was changed and nothing was run.
Lanes are from AGENTS.md §0, and every `file:line` is from `master`.

---

## Point 1: a gender icon at registration

**The clinic's words:** "Patient registration: when the gender is chosen, we didn't add a photo. Better to add an icon, man or woman, as the patient's visual identity."

**What exists today**
- The gender control is the kit `SegmentedControl`, with text-only Male and Female buttons:
  - `client/src/components/patients/PatientForm.tsx:51,151-161`. This form backs *Add patient* (`pages/AddPatient.tsx`, which also handles `?walk_in=1` *Register and check in*) and *Edit patient* (`pages/EditPatient.tsx:103-108`, including `?complete=1`).
  - `client/src/components/patients/QuickPatientDialog.tsx:19,128-136`, opened from booking at `BookAppointmentDialog.tsx:478`.
  - Since MVP v1.13 the forms offer male and female only. The API still accepts `other` (`docs/status-report.md:492`, §7 table `:1140`).
- `SegmentedOption` already has an `icon` slot (`packages/ui/src/SegmentedControl.tsx:8,147`). It is used today by the waiting-room view switch (`client/src/components/dashboard/WaitingList.tsx:178-179`).
- The kit already draws a **man figure and a woman figure** (`packages/ui/src/Avatar.tsx:14-27`). Without a photo, `Avatar` shows them instead of initials (`:64`). They are not exported.
- Only the **patient list** uses those figures (`pages/PatientsList.tsx:237` → `packages/ui/src/Table.tsx:74`).
  - Every other patient picture goes through `ImageAvatar`, which strips `gender` (`client/src/components/ImageAvatar.tsx:4`), so it shows **initials**. That covers the hub header (`hub/PatientHubHeader.tsx:283,309`), the pre-visit card (`PatientCard.tsx:42`), the search results (`PatientSearchBox.tsx:204`, `layout/HeaderPatientSearch.tsx:132`) and the form's photo box (`components/PhotoPicker.tsx:57-62`).
  - The profile showed the figure from commit `1a9d0da` (2026-09-30). The 021 hub (`b8077bf`) dropped it.
- Gender is shown as text only, in three places:
  - the hub header (`PatientHubHeader.tsx:216`);
  - the patient strip (`PatientStrip.tsx:81-85`);
  - the pre-visit card (`PatientCard.tsx:55`).
- lucide-react 1.55 also has `Mars` and `Venus` (♂ ♀) at `node_modules/lucide-react/dist/esm/icons/{mars,venus}.mjs`.

**Gap and reading of the request.** "We didn't add a photo" most likely means that a patient without a photo shows initials where a man or woman figure would identify them. Icons on the two buttons alone would only half answer that.

**Conflict.** Spec §7 rule 12 (`docs/mvp-specification-v1.md:1264-1266`) says a photo is "shown on every patient card, **initials when none**". A figure instead of initials amends that rule (H1). The patient list already deviates from it.

**Owner decision D1: how far the gender figure goes**
- **A.** Figure + text on the Male / Female buttons only (registration, quick registration, edit). No spec change.
- **B. (recommended)** A, plus the figure as the default picture of a patient without a photo: the form's photo box (it changes live when the gender is picked), hub header, pre-visit card and search results. Initials stay when gender is unknown or `other`.
  - Amends §7 rule 12: "the gender figure when none, initials when the gender is not recorded".
  - Why: it matches the clinic's words, repairs the hub regression and makes every patient picture match the patient list.
- **C.** Text only (no change).
- *Rejected:* blue / pink colour coding. It is colour alone (AGENTS §6 "never colour alone") and the tokens forbid palette colours.

**Design**
- Kit:
  - Export the two figures as `PersonFigure({ gender, className })` from `Avatar.tsx` and add it to `packages/ui/src/index.ts`.
  - They are `currentColor` and `aria-hidden`, so they are token-safe and readable in both themes.
- Client:
  - Add one `genderOptions(t)` helper (`components/patients/gender.tsx`) returning `{ value, label, icon: <PersonFigure className="h-5 w-5"/> }`. It is used by `PatientForm.tsx:159` and `QuickPatientDialog.tsx:135`.
  - The text label stays, so the accessible name is "Male" / «ذكر» unchanged.
  - With B: `ImageAvatar` accepts `gender`. The patient call sites pass `patient.gender` and `PhotoPicker` takes `gender` (`values.gender` from the form). Staff avatars (`MyCard`, `DoctorCard`) pass none.
- Server: none. Patient shapes already carry `gender`; check the header-search card payload while planning.
- i18n: no new keys.
- Tests first:
  - `packages/ui/test/AvatarGender.test.tsx`: `PersonFigure` renders an `aria-hidden` SVG.
  - Client form tests: the radio "Male" holds an `svg` and keeps its name.
  - With B: `ImageAvatar` without `src` and with `gender="female"` shows the figure, not initials.
  - Add a gallery row (`pages/dev/Gallery.tsx`).
- **Lane and size:** A is **Lane 1**, about 5 files / 50 lines. B is **Lane 3 (H1, one-line §7 amendment)**, then built as Lane 1/2, about 10 files / 120 lines.

---

## Point 2: date of birth order (day / month / year), no future dates

**The clinic's words:** "Date of birth: order it day / month / year. At registration no future dates should appear, only today and before (future options are illogical)."

**What exists today**
- Both entry points use the native picker, the kit `Input type="date"`:
  - `PatientForm.tsx:139-148` (required unless editing an incomplete patient, `:43-46`; focused by `?complete=1`, `:65-74`);
  - `QuickPatientDialog.tsx:127`.
  - Neither sets `max`. Other forms already cap past dates with `max={localToday()}` (`derm/ObservationDialog.tsx:69`, `perio/MicrobiologyDialog.tsx:65`, `pages/DataRequests.tsx:241`).
- **Why it shows month/day/year:** a native date input is formatted by the browser or OS locale, never by the page's `lang` or `dir`.
  - MDN: "the displayed date is formatted based on the locale of the user's browser".
  - Chrome: "Web authors have no way to change the date format".
  - The dentist's browser is likely in English (US). AGENTS.md:298 already lists "the browser locale for dates" as a paid-for mistake.
  - Everything the app *displays* is already day-first: `dateLocale` = `en-GB` / `ar-SA-u-ca-gregory` (`packages/ui/src/dateLocale.ts:7`, used at `PatientHubHeader.tsx:175`, `OverviewTab.tsx:400`).
- **The server already refuses a future birth date** (`validation.future_date`):
  - create at `server/src/modules/patient/patient.validator.ts:13-23,66`;
  - update at `:79`;
  - import at `patient.rules.ts:88-96` (via `patient-import.rows.ts:155`).
  - **Edge bug:** it compares `new Date('YYYY-MM-DD')`, which is UTC midnight, with `Date.now()`. Today's date is therefore refused between 00:00 and 03:00 in Riyadh (until 04:00 in UAE/Oman). The precedent fix is the clinic's day via `repo.timezoneOf` (`modules/data-request/data-request.service.ts:104-106,149`).
- There is no lower bound. `isISO8601` accepts `0199-05-04`.
- §7 says "not in the future" only for import (rule 15, `:1296`). The patient table row (`:1139`) does not.
- The kit has no date control. The closest pattern is `TimeField`, which builds a field from parts with kit Selects, a group `aria-labelledby` and emits `''` until complete (`packages/ui/src/TimeField.tsx:52-136`).
- AGENTS §6 says "kit only", so a new control belongs in `packages/ui`. Its labels go into `KIT_I18N_KEYS` (`packages/ui/src/i18n-keys.ts`), and `checkKitKeys` makes **both** the client and the console define them (`client/src/test/locales.test.ts`, `admin/src/test/architecture.test.ts`).
- Arabic-Indic digits are already folded elsewhere: `client/src/components/intake/intake.ts:77-88`, `packages/ui/src/arabic.ts:11,19`.
- Other uses: ~47 native date inputs in the clinic app and 7 in the console (booking, filters, derm, perio…). These are "choose a date" fields and are out of scope here.

**Gap**
- The entry order follows the device, not the clinic.
- The picker offers future days. The server refuses them only after *Save*.

**Owner decision D2: the birth-date control**
- **A. (recommended)** Three typed boxes **Day / Month / Year**: the "memorable date" pattern of GOV.UK, NHS and ONS.
  - Fastest when copying from an ID card, no calendar scrolling.
  - Smashing's birthday-picker study recommends exactly this and calls dropdowns "the UI of last resort".
- **B.** Three dropdowns, like `TimeField`. No typing errors, but a ~120-year list (slow by mouse) and no paste.
- **C.** Keep the native picker, add `max` and a hint. It fixes the future dates but **not** the order (browser locale).
- Scope: the birth date only (registration, quick registration, edit). The 47 other date fields are a separate decision if the clinic raises them.

**Owner decision D3: oldest allowed year**
- none (today);
- **1900 (recommended)**, as a client check plus the server validator and import rule;
- age ≤ 130.
- Any bound is a new rule (H1, a §7 amendment). "None" keeps D2 in Lane 2.

**Design (D2 = A)**
- **Kit `DateField`** (`packages/ui/src/DateField.tsx`):
  - Structure: a `fieldset` / `legend` group holding three kit-styled text inputs, each with a small visible label ("Day" «اليوم», "Month" «الشهر», "Year" «السنة»).
  - Inputs: `inputMode="numeric"`, `maxLength` 2 / 2 / 4, `dir="ltr"` per box.
  - The group follows the document direction, so the day comes first in reading order: on the right in Arabic, as the app prints dates in Arabic.
  - Hint (caller): "For example, 27 3 1985" / «مثال: 27 3 1985».
  - Props: `value` (`YYYY-MM-DD` or `''`), `onChange(value, state)` with state `empty | partial | invalid | after_max | before_min | valid`, plus `max`, `min`, `required`, `error`, `name`, and a forwarded ref to the day box (for `?complete=1`).
  - Box names `date_of_birth_day` / `_month` / `_year`. `aria-invalid` goes on the group and on the bad part only. `focusFirstInvalid` already focuses a group's first input (`client/src/hooks/useFieldErrors.ts:20-28`).
  - Arabic-Indic and Persian digits are folded to Latin.
  - **No auto-advance** between boxes (GOV.UK-derived guidance as published by ONS / Ripple / Tallinn).
  - `autoComplete="off"`, **not** `bday-*`: the receptionist types *the patient's* date, and NHS limits `bday-*` to "the user's own date of birth".
  - New kit keys `date_field.day|month|year` go in client **and** admin en/ar.
- **Client:**
  - `PatientForm.tsx:139-148` and `QuickPatientDialog.tsx:127` use it with `max={localToday()}`.
  - On *Save*, a non-valid state blocks the request with a field error:
    - `add_patient.dob_incomplete`: "Enter the day, month and year" / «أدخل اليوم والشهر والسنة»;
    - `add_patient.dob_invalid`: "Enter a real date" / «أدخل تاريخًا صحيحًا»;
    - `add_patient.dob_future`: "Date of birth cannot be after today" / «لا يمكن أن يكون تاريخ الميلاد بعد اليوم»;
    - (D3) `add_patient.dob_too_old`.
  - Optional read-back under the field: «27 مارس 1985 · 41 سنة». It uses `dateLocale` and the existing `ageParts`, and confirms which number was the day.
  - `form-values.ts:11,78,106` and the API stay `YYYY-MM-DD`, so nothing changes on the wire.
- **Server:**
  - Compare the date string with the **clinic's** today in the service (keep a coarse validator check). The same applies to import (`patient.rules.ts:94`).
  - (D3) Lower bound in `requiredPastDate` / update / `checkDateOfBirth`.
  - §7 table row: "not after the clinic's today".
- **Tests first:**
  - Kit `DateField.test.tsx`: order in both directions, Arabic digits, 31/02 is invalid, `max`, no auto-advance, labels.
  - Client: `AddPatient` / `QuickPatientDialog` refuse a future or partial date without a request. `EditPatient.test.tsx:49` currently reads one input with value `1990-05-01`.
  - Server: today's date is accepted at 01:00 Riyadh; tomorrow is refused.
  - e2e: `e2e/critical-path.spec.ts:115`, `e2e/arabic.spec.ts:46` and `e2e/reception.spec.ts:17` fill `input[name="date_of_birth"]` and must fill three boxes (a helper).
- **Lane and size:**
  - **Quick relief now (Lane 1, ~3 files / 10 lines):** `max={localToday()}` on both inputs, which removes the future days from the picker. This can ship before D2.
  - **Server "today" edge (Lane 1, ~3 files / 40 lines with tests).**
  - **DateField (Lane 2, ~16 files / ~450 lines with tests):** kit, client, admin locales, gallery, 3 e2e specs, stories EN+AR. It is Lane 3 if D3 sets a bound.

---

## Point 3: rename "Waiting room" (غرفة الانتظار) to "Waiting list" (قائمة الانتظار)

**The clinic's words:** "Better to rename 'Waiting room' to 'Waiting list'."

**What exists today**
- **This is a reversal.** On 2026-10-19 (owner's reception walk, note N2 "the dashboard's waiting list is unrelated to the nav bar's waiting list") both screens were «قائمة الانتظار». Commit `7254f22` split them:
  - the day's queue became «غرفة الانتظار» / *Waiting room* (previously «قائمة المنتظرين» in the top bar);
  - the appointment waitlist (`/waitlist`, §8) became «قائمة انتظار الحجز» / *Waitlist*;
  - sources: `client/src/components/dashboard/WaitingList.tsx:31-35`, `docs/feedback/2026-10-22-reception-notes.md:15`, `docs/status-report.md:555,1003`.
  - So the waitlist's Arabic label is **already** distinct («قائمة انتظار الحجز», `client/public/locales/ar/translation.json:1096-1127`, `:194`, `:470`, `:2431`). The clinic's wording would not bring the old clash back in the **client**.
- **Server Arabic still calls the booking waitlist «قائمة الانتظار»** (`server/src/config/locales/ar/translation.json:85-86` errors, `:386-388` success messages from `waitlist.controller.ts:14`). After the rename these would read as the waiting list, so they must become «قائمة انتظار الحجز».
- The spec itself calls the queue "the waiting list of the clinic dashboard" (§8 rule 18, `mvp-specification-v1.md:1579,1587`; §15 `:3780,3890`). It says "waiting room" in rules 22 and 27 (`:1611,1695`). It fixes no Arabic label, so a label change needs no amendment.
- The physical hall is a third name, «صالة الانتظار» / *Waiting hall* (`ar :1006,1011,5914,5919`). It is unaffected.
- Strings to change (Arabic, recommended option A):
  - Client `ar/translation.json`, 14 values: `:137`, `:140` (dashboard.waiting_list title / refresh_failed), `:350`, `:355` (walk_in_checkin), `:477` (admit_unpaid.hint), `:1002`, `:1009`, `:1010` (branch_settings.calls), `:1404` (invoice_on_complete), `:3687`, `:3688` (topbar.queue / queue_title → «قائمة الانتظار» / «قائمة انتظار اليوم»), `:4347` (checkin_payment_required → «الدفع قبل الدخول إلى قائمة الانتظار»), `:5871`, `:5876` (waiting.view_label / table_label).
  - Server `ar`, 6 values: `:380`, `:808`, `:895`, `:896`, `:897`, `:943`. Plus the 5 waitlist values above.
  - Test: `client/src/test/pages/AdminBillingSettings.test.tsx:164` (Arabic checkbox name).
  - Docs: `docs/user-stories-and-workflows.ar.md` (21 × «غرفة الانتظار»), and a status-report line.
  - Untouched: help.json, the landing site and e2e (no hits). The console's «قائمة الانتظار» (`admin/.../ar/translation.json:1673`) is a job queue, operators only, and can stay.
- English, if it changes too:
  - 14 values `en :137,140,342,347,465,986,993-994,1388,3623-3624,4255,5715,5720` and server `en :380,808,895-897,943`;
  - 5 test files (`TopHeader.021.test.tsx:201-219`, `PreVisitPanel.test.tsx:259`, `WaitingList.view.test.tsx:27,37`, `AdminBillingSettings.test.tsx:122,131`, `WalkInCheckInDialog.test.tsx:111`);
  - "Waiting list" vs "Waitlist" are synonyms in English, so the waitlist would need renaming to "Appointment waitlist" (the link already says so, `en/translation.json:186` `waitlist_link`).

**Owner decision D4**
- **A. (recommended)** Arabic only: the queue becomes «قائمة الانتظار». The booking waitlist stays «قائمة انتظار الحجز» on every surface (including the 5 server messages). English stays "Waiting room".
  - Why: the clinic works in Arabic and the client already disambiguates.
- **B.** Both languages: "Waiting list" plus the waitlist renamed "Appointment waitlist" everywhere. More churn and 5 test files.
- **C.** «قائمة انتظار اليوم» for the queue: the most unambiguous, but not the clinic's wording.
- **D.** Keep «غرفة الانتظار» (the 2026-10-19 decision).
- **Lane and size:** **Lane 1** (label only, S5; the spec fixes no Arabic label), about 4 code files / ~35 values + the AR stories doc. It starts only after D4, because it reverses an owner-requested fix.

---

## Ordered tasks

1. **Lane 1, needs no decision.** `max={localToday()}` on the birth-date inputs (`PatientForm.tsx:139-148`, `QuickPatientDialog.tsx:127`), test first.
   - Also mark Gender `required` in `QuickPatientDialog.tsx:128-136`. The server requires gender on create (`patient.validator.ts:67`), but the dialog shows no asterisk and allows deselecting, so the refusal only comes after *Save*.
2. **Lane 1, needs no decision.** Server: the birth date is compared with the clinic's day (validator / service / import rule), test first at 01:00 Riyadh.
3. **Owner** answers D1–D4.
4. **Lane 1 (D4).** Arabic label pass + server waitlist messages + the Arabic test + the AR stories doc.
5. **D1.** A is Lane 1. B starts with a Lane 3 notice (§7 rule 12), then:
   - `PersonFigure` export → `genderOptions` → `ImageAvatar` / `PhotoPicker` gender → gallery.
6. **D2 / D3.** A Lane 2 feature `NNN-birth-date-entry`. A Lane 3 notice first if D3 sets a bound.
   - Kit `DateField` + tests → forms → server bound (D3) → e2e helper → gallery, stories EN/AR, §7 table row, status report.

Sources:
- [MDN input type=date](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/input/date)
- [Chrome: input type=date FAQ](https://developer.chrome.com/blog/quick-faqs-on-input-type-date-in-google-chrome)
- [NHS date input](https://service-manual.nhs.uk/design-system/components/date-input)
- [GOV.UK date input](https://design-system.service.gov.uk/components/date-input)
- [ONS dates pattern](https://service-manual.ons.gov.uk/design-system/patterns/dates)
- [Smart Interface Design Patterns: birthday picker](https://smart-interface-design-patterns.com/articles/birthday-picker/)
