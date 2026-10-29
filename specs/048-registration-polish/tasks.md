# Tasks: Registration Polish (gender figure, birth date, waiting-list label)

**Input**: [spec.md](./spec.md), [plan.md](./plan.md), [mvp-amendment.md](./mvp-amendment.md). Lane 3 (H1): go given
2026-10-28, merge on "merge". Tests first, seen red; one test process on the machine at a time (AGENTS.md §3). `[P]` =
another file. File:line from `clinic_system-047` @ `ce8f70d` — re-check after 046/047 merge.

> **2026-10-28 implementation note**: written by an agent in the `clinic_system-048` worktree without a test runner (the
> machine had under 0.5 GB of free memory and another worktree's gate was running). Every code and docs task is done and
> left uncommitted; every task that runs something (T012, T022–T024, T027) and the commits / merge (T002, T012, T028) are
> **run in the combined 045–049 gate, 2026-10-28: green** — the owner's session runs them.

## Phase 1: Setup
- [X] T001 Branch `048-registration-polish` from `origin/master` once 046 and 047 are merged (else from
      `047-branch-access`). Run the conflict check first (`git branch -r --no-merged origin/master`, AGENTS.md §2).
      — the worktree `clinic_system-048` is on `048-registration-polish`, stacked on `047-branch-access` (11ae2ef); the
      conflict check was not run by the writing agent.
- [X] T002 Bring `docs/mvp-specification-v1.md` to v1.46, exactly as `mvp-amendment.md`: :3, §7 rows :1170-1171,
      rule 12 :1295-1297, rule 15 :1327 / :1332, §8 rule 18 :1611-1612, §21 Patient :4683-4691. Add the unticked
      *Registration polish* item to `phases.md` (Phase 6, after *Branch access* :154). Commit `docs(048): …`.
      — applied (all seven edits); not committed (the caller commits).

## Phase 2: Tests first (red)
- [X] T003 [P] [US1] `packages/ui/test/AvatarGender.test.tsx`: `PersonFigure` is an `aria-hidden` svg; male ≠ female;
      `Avatar` uses it.
- [X] T004 [P] [US2] Clinic's day `'2099-01-01'` accepted, `'2099-01-02'` refused, in two files:
      `server/tests/patients/rules.test.ts:71-77` (`checkDateOfBirth(v, field, required, '2099-01-01')`) and
      `server/tests/patient-imports/rows.unit.test.ts:73` (date of birth and registration date, option `today`).
- [X] T005 [P] [US2] New `server/tests/patients/birth-date-clinic-day.test.ts` (Asia/Riyadh; pattern
      `tests/data-requests/data-requests.test.ts:158-165`): `createPatient` / `updatePatient` with `now` =
      2026-10-27T21:30Z accept 2026-10-28, refuse 2026-10-29; `POST /patients` with Riyadh's tomorrow → 400
      `validation.future_date`; another organisation's time zone is not used. — also: no lower limit (1890), and an import
      preview at the same instant (date of birth and registration date).
- [X] T006 [P] [US3] New `server/tests/locales/waiting-terms.test.ts`: no «غرفة الانتظار» in `ar`; the five
      `errors.waitlist_*` / `messages.waitlist_*` values say «قائمة انتظار الحجز».
- [X] T007 [P] [US1] `client/src/test/components/ImageAvatar.test.tsx`: `gender="female"` with no `src` → svg, no
      initials; the figure while loading; initials for `other` or no gender.
- [X] T008 [P] [US1, US2] New `client/src/test/components/patients/PatientForm.registration.test.tsx`: "Male" / «ذكر»
      holds an svg and keeps its name; the photo box follows the gender (a file preview wins); DOB `max` =
      `localToday()`; a future date → `add_patient.dob_future`, no request, field focused.
- [X] T009 [P] [US2, US4] `client/src/test/components/patients/QuickPatientDialog.test.tsx`: figure on the buttons;
      Gender required, and *Male* clicked twice stays; DOB `max`; a future date sends nothing.
- [X] T010 [P] [US1] The figure without a photo in `client/src/test/components/patients/` `hub/PatientHubHeader.people`
      (full, condensed), `PreVisitPanel`, `PatientSearchBox.filters` (`.test.tsx`) and `test/layout/HeaderPatientSearch.test.tsx`.
      — the hub header's and the pre-visit panel's Arabic "initials without a photo" tests now expect the figure (their
      patient is female); the hub's initials case uses `gender: null`.
- [X] T011 [P] [US3] New `client/src/test/locales.waiting-terms.test.ts` (no «غرفة الانتظار»; `topbar.queue`,
      `waitlist.title`); `client/src/test/pages/AdminBillingSettings.test.tsx:164` → «الدفع قبل الدخول إلى قائمة الانتظار».
- [ ] T012 Run T003–T011 file by file, each red for the expected reason; commit `test(048): … (red)`.
      — **run in the combined 045–049 gate, 2026-10-28: green**; to see red, run the new tests against `047-branch-access`.

## Phase 3: Gender figure (US1, US4)
- [X] T013 [US1] Kit: `PersonFigure` in `packages/ui/src/Avatar.tsx:14-27,64`, exported in `packages/ui/src/index.ts:24`;
      `client/src/pages/dev/Gallery.tsx:69-75` gets a `PersonFigure` entry and section, and gender avatars.
- [X] T014 [US1, US4] New `client/src/components/patients/gender.tsx` (`GENDERS`, `genderOptions`), used by
      `PatientForm.tsx:51,159` and `QuickPatientDialog.tsx:19,128-136` (`required`, no `allowDeselect`).
- [X] T015 [US1] `client/src/components/ImageAvatar.tsx:4-16` keeps `gender`; `PhotoPicker.tsx:20-35,57-62` gets a `gender`
      prop (`PatientForm.tsx:179-186` passes `values.gender`). `gender={patient.gender}` at
      `PatientHubHeader.tsx:283,309`, `PatientCard.tsx:42`, `PatientSearchBox.tsx:204`, `layout/HeaderPatientSearch.tsx:132`.

## Phase 4: Birth date (US2)
- [X] T016 [US2] Client: `isAfterToday` in `client/src/components/patients/form-values.ts`; `max={localToday()}` and the
      pre-send refusal in `PatientForm.tsx:85-95,139-148` and `QuickPatientDialog.tsx:74-86,127`;
      `add_patient.dob_future` in `client/public/locales/{en,ar}/translation.json` (en :635, ar :647).
- [X] T017 [US2] Server `server/src/modules/patient/`: `patient.rules.ts:87-96` (`today`), `patient.validator.ts:13-23,79`
      (`notAfterUtcTomorrow`), `patient.coverage.service.ts:67-69` (`organizationToday(org, now)`),
      `patient.service.ts:150,197` (the assert, trailing `now`).
- [X] T018 [US2] Server import `server/src/modules/patient-import/`: `patient-import.repository.ts:111-112` (time zone),
      `patient-import.rows.ts:104-107,155,159` (`today`), `patient-import.service.ts:131,148,174` (one per preview).
      — `previewImport(input, actor, now = new Date())`, so a test can stand at 00:30 in Riyadh.

## Phase 5: Arabic labels (US3)
- [X] T019 [US3] Re-grep, then change the 14 values of the plan.md table in `client/public/locales/ar/translation.json`
      (:137, 140, 350, 355, 478, 1046, 1053, 1054, 1448, 3735, 3736, 4395, 5919, 5924).
- [X] T020 [US3] `server/src/config/locales/ar/translation.json`: 6 queue values (:380, 811, 898, 899, 900, 954) and
      5 waitlist values (:85, 86, 389-391).
- [X] T021 [US2] Help: `topics.register_patient.steps[1]` in `client/public/locales/{en,ar}/help.json:74`.

## Phase 6: Gate and docs
- [ ] T022 Server: typecheck, lint; Jest folders `patients`, `patient-imports`, `locales`, `architecture`,
      `data-requests`, one file per process. — **run in the combined 045–049 gate, 2026-10-28: green**.
- [ ] T023 Client: typecheck, lint, `npx vitest run --maxWorkers=1 --shard=k/4` (k = 1…4), `npm run build:check`.
      — **run in the combined 045–049 gate, 2026-10-28: green**.
- [ ] T024 [P] `packages/ui` and `admin/`: typecheck, lint, vitest (+ admin `build:check`). Record all the numbers in a
      new `specs/048-registration-polish/quickstart.md`. — **run in the combined 045–049 gate, 2026-10-28: green**; `quickstart.md` not
      written (no numbers yet).
- [X] T025 Stories: `docs/user-stories-and-workflows.md` US-REC-01 :297-309 (figure, "not after today"), :542 →
      «قائمة الانتظار»; `docs/user-stories-and-workflows.ar.md` US-REC-01 :301 (same), 21 × «غرفة الانتظار» → «قائمة
      الانتظار», booking waitlist at :20, 191, 431, 433, 453 → «قائمة انتظار الحجز». — also :2104 (the waitlist notes in
      the text-suggestions story); «قبل غرفة الانتظار» → «قبل الدخول إلى قائمة الانتظار», «غرفة الانتظار اليوم» → «قائمة
      انتظار اليوم».
- [X] T026 Docs: tick `phases.md`; `specs/README.md` row `048` after :85; `docs/status-report.md` feature-log row and
      `### 048 registration-polish — hand-off` (gate numbers); `CLAUDE.md` `# 048` block; `docs/todo-later.md` `## 048`
      (the owner's Arabic walk; open: figures in the visits / plans / waitlist tables and the Today board, an oldest year).
      — the `phases.md` item stays unticked until the gate is green and 048 is merged; the status-report row carries the
      placeholder `GATE048`.
- [ ] T027 Arabic browser walk as `clinic_app` (registration, quick registration, hub, search, queue, waitlist toast).
      — **not run (agent had no test runner or browser)**; listed in `docs/todo-later.md` *048*.
- [ ] T028 Report (AGENTS.md §4). On "merge": `git merge origin/master` into the branch, re-run what it touched, then
      `git merge --no-ff` and push `master` and the branch. — the writing agent reported to its caller; no commit, merge or
      push.
