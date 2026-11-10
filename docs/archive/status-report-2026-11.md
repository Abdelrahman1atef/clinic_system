> **Archived 2026-11-10 (owner decision).** This was the session hand-off and feature log up to 2026-11-06. It is kept for
> history only and is not maintained. Current state: `docs/agents/claude-queue.md` (open work, the owner's review gate),
> `docs/agents/claude-queue-done.md` (finished tasks with commits), `docs/agents/current-plan.md` and
> `docs/audits/2026-10-25-production-readiness/16-status-2026-10-31.md`. The deploy *Release record* moved to
> `docs/operations/release-rollback.md`.

# Status Report — Clinic Management System

> **Purpose**: the session hand-off document. It says what is built, how it was verified by the agent,
> and what the owner must still test by hand. Read it right after `phases.md` at the start of every
> session and **update it at the end of every feature** (same discipline as `phases.md`).
>
> **Last updated**: 2026-10-23 · **Branch policy**: features are built on `NNN-short-name` branches and
> merged straight into `master` (no pull requests — owner decision 2026-09-21).

## 0. Backlog

The backlog 001–041 is finished (MVP spec v1.40, constitution 1.4.4). 039 (payment before the waiting room, v1.35) and 040
(text suggestions, v1.36) were added by the owner during the final walk of 2026-10-23 and merged into `master` on 2026-10-24
(01101ef, `--no-ff` from `chore/final-walk`) with the walk's fixes and the owner's other requests: several teeth per new
procedure, dialogs that never close on a click outside, walk-in check-in at any hour with payment first (v1.37 §8 rule 23,
also a doctor's walk-in visit), the clinic currency (v1.37 §12 rule 34), Codex hand-off rules (AGENTS.md §0a). Local gate
248/248 green. The walk itself is recorded in `docs/walks/final-walk.md` (136 stories, 37 findings). Open owner
items live in `docs/todo-later.md` and `docs/owner-actions.md`. Client bundle: 266.9 / 267 KB — the next client change
must make room first (lazy-load something) or raise the budget with the owner.

**Visual check 2026-10-24** (branch `chore/visual-check-2026-10-24`, MVP v1.38): every app opened in the local browser (clinic
app, operator console, public site) and the final walk's changes looked at on screen in Arabic — time ranges and *Copy to other
days* chips, dialogs that ignore an outside click and warn before losing changes (the dialog's own *Cancel* closes without a
warning, by design), the walk-in dialog (no slot, fee and payment-first box), the locked clinic currency, several teeth per
procedure (count and total). Fixed: the visits list, patients list, visit page and calendar columns named people in English in
the Arabic interface (now the interface-language name, as elsewhere). Owner requests: the consultation is the first of the
visit's services (§12 rule 35, `GET /encounters/:id/consultation`), and a waiting-room card puts its details and actions on
one row where the board is wide enough (two rows otherwise, actions under the details).
Also (owner request, v1.39): *Create clinic* in the console can give the Owner a **first-time password** instead of the
e-mailed link (§25 rule P61); signing in with it opens no session and goes straight to *Choose your own password* (§6
rule 34, `identities.must_change_password`, migration `20261024100000_identity_password_change`). The rarely used sign-in
steps (forgot password, set password, authenticator setup) now load on demand to keep the first download within budget.

**041 waiting-room table** (MVP v1.40 §8 rules 24–27; Codex's queued task, owner decisions 2026-10-24; branch
`041-waiting-room-table`): the dashboard's waiting room is a table of today's arrivals ordered by a daily ticket per branch
(given by the database at the first arrival, every arrival path), with an actions column (icons + *More*, the same actions as
the cards through `useTodayActions`), file number, patient, doctor / room, visit, arrival, waiting time, status with *Called
hh:mm ×n*, payment, *Checked in by* and — for payment readers — *Fee taken by*; *Call patient*; the branch's call mode (table
only / sound / waiting-hall screen `/waiting-display`, no patient names); *Table / Cards* per user. Also on the branch:
*Skip for now* on the authenticator set-up step in development only (owner request).

*Verified by Claude (2026-10-24):* the full local gate is green, 251 of 251 steps (every server test folder, client 8 shards,
admin, landing, ui; client first download 252.5 KB of 267). The gate caught three things, all fixed: the kit's toast
provider left its auto-dismiss timers running after unmount (an error after a test run), the doctor's *Today at a glance*
test still expected the open card (the card starts collapsed since `af29e30` on master), and the table's *More* menu used raw
buttons. Live check in the local browser on a throwaway demo database (`clinic_system_walk041` — the owner's dev database was
not touched): tickets 1–5 by arrival (the two still to pay included), filters with counts, action names on hover, *More*,
*Call patient* twice → *Called 9:36 PM ×2* still *Checked in*, *Cards* kept after a reload with the tickets on the cards,
Arabic and English, 390 px (the pinned first column carries ticket, name and file number; the page never scrolls sideways —
FR-025 reworded after this check), *Calling patients* saved, the hall screen showed a call from another session within 7 s
with no patient name, and *Table only* turns it off. Not checked live: the chime's sound and *Fee taken by* with two people —
both covered by tests and left for the owner's walk (`docs/todo-later.md` *041*).

---

## 1. How to run it

See `docs/coworker-setup-guide.md` (PostgreSQL and Redis, database roles and seed, the API, the clinic app, the operator
console, the public site, checks before a commit).

## 2. Roadmap status

See `phases.md` — the phase checklist is kept there only.

## 3. Verified by the agent (automated; the latest gate numbers per feature are in the feature log, §6)

| Area | How | Result |
|---|---|---|
| **022 services-billing-payments (MVP v1.17)** — built 2026-10-07 on branch `022-services-billing-payments` (T001-T045; T046 commit/merge waits for the owner). **Last full runs**: server `npx jest --runInBand --forceExit` 161 suites / 3105 tests — 3104 passed, 1 failed in the full run (`exchange/export-permissions` audit-entry lookup picked another test's export of the same patient) and the file passes alone 13/13; server lint and build clean; client `vitest run --maxWorkers=3` 199 files / 1819 tests — 1817 passed, 1 skipped, 1 failed in the full run (`PerioExam` *completes a draft after a confirmation*, load timing) and the file passes alone 11/11; client lint 0 errors (warnings of the existing `set-state-in-effect` kind) and build clean. **Migration rehearsal (T042)** on a scratch database built with every migration before `20261006200000_billing`, two services added (price 120.50 active; price 40 status `retired`): one `migrate deploy` gives `default_price` 120.50 / 40.00, status `active` / `inactive`, `organization_id` from the branch; a second deploy applies nothing; `prisma migrate diff` against `schema.prisma` is empty; the scratch database was dropped. **Entry points (rules 6a, checked in code)**: every page has its route and nav item (`nav.billing`, `nav.administration`), and every dialog is mounted from its entry point of ui.md (Payment: Today card, hub *Billing* tab, invoice page; Refund: Payments page, invoice page; CreditNote: invoice page, visit procedure prompt; InsurerPayment: receivables; PlanInvoice: plan page; *My income*: `MyCard` and the sidebar); the SC-001 path is Today *Open invoice*, *Issue* (no confirmation), *Record payment* (amount and *Cash* pre-filled), *Save* = 4 clicks. **Not run by the agent**: the browser walk of quickstart 1-12 in English and Arabic as each role and the SC-005 PDF timing (react-pdf cannot run under jsdom; no browser session was used) | Jest, Vitest, oxlint, tsc / vite build, `prisma migrate diff`, migration rehearsal, code review of entry points | ✅ (agent walk done 2026-10-08; print/PDF for the owner) |
| **020 front-desk-intake (MVP v1.15)** — built 2026-10-01 on branch `020-front-desk-intake` by a worker session of the multi-worktree build (tasks T001–T028 and T030; the controller session merges). **Last full runs, all green**: server `npx jest --runInBand --forceExit` 99 suites / 1637 tests (baseline on this branch before the feature: 92 / 1470), server lint (the one pre-existing warning) and build; client `npm test -- --maxWorkers=3` 103 files / 1015 tests (baseline: 97 files / 926 tests; in the baseline's full parallel run one `DentalChartSection` lazy-chart case timed out under load and passed when its file was run alone), client lint (35 warnings, the same count as the baseline, none in the new files, no errors) and build (`FollowUps` is its own lazy chunk). **Migration** `20261001113728_visit_intake`: `prisma migrate diff` empty on the dev and test databases; **rehearsal (T028)** on a copy of the dev database made before the migration (`createdb -T clinic_system`): one deploy takes `role_permissions` 153 → 162 and `permissions` 45 → 47 with exactly the grants of data-model *Permissions* (Owner/Admin/Assistant/Receptionist `encounters:record_intake` all, Doctor own; Owner/Admin/Receptionist `follow_ups:read` all, Doctor own; a custom role added to the copy got none), the three CHECK constraints and the four indexes exist, a second deploy applies nothing and changes no count, the CHECKs and the unique `appointment_id` refuse bad rows by hand; the copy was dropped. **Server tests**: `intake/rules` (every field's min, max, below, above, too many decimals; body-mass index incl. rounding and out-of-range; empty intake) against `intake-reference.json`; `migrations/visit-intake-grants` (defaults with scopes for every organisation, second run changes nothing, custom roles get neither pair, an administrator's narrowed grant is not widened back, the step says the same as `config/permissions.ts`); `audit/middleware` (intake writes resolve to no middleware entry, a visit-intake read is a read of the visit, existing routes unchanged); `intake/appointment-intake` (201 then 200 on one row, omitted fields cleared, `random` by default and timing dropped without a value, partial and note-only intakes, 400 `errors.intake_empty`, 400 with the field and its range for each of the nine fields (and in Arabic for one of them), diastolic not lower than systolic, today's scheduled / confirmed / checked-in accepted and other days refused, in-progress accepted, completed / cancelled / no-show refused, inactive patient refused, the intake kept with a cancelled, no-show or rescheduled appointment and absent from the new one, two appointments of one day, another provider's and another organisation's appointment 404, `data: null` before the first save, a custom appointments-only role 403, the accountant 403, the response has only the `Intake` keys, the receptionist 403 on the visit and on both visit intake routes); `intake/encounter-intake` (a visit shows its appointment's intake with no write in between, a save from the visit changes the same row and stamps `encounter_id`, a correction from the appointment reaches the in-progress visit, a walk-in visit has its own row, restart after cancel shows the appointment's intake and re-stamps it, completed and cancelled visits read-only, assistant on in-progress visits of the branch and 404 on a completed one, another doctor 404, receptionist and accountant 403, a reader without `record_intake` 403 on PUT, no timeline entry, the read recorded as a read of the visit); `intake/audit` (create with the values, update with only the changed fields, nothing for an unchanged save, a read only when an intake is returned, never an appointment entry); `follow-ups/list` (row fields and nothing else, booking = earliest scheduled / confirmed appointment of the pair from today, done rows, inactive and deceased patients, 12-month rule with `older`, no-date rows last, overdue, provider and not-booked filters, pagination, doctor own rows only, assistant and accountant 403, other organisations excluded); `follow-ups/sources` (a second source merged, sorted and paginated with the built-in rows, `not_booked` over every source, a throwing source logged and skipped, replace and remove); the five routes in `auth-matrix` and `rbac/matrix`. **Client tests**: `intake` mirror parity with the server fixture, `parseNumber` (Arabic-Indic digits, `٫`), access helpers, `summaryLine`; `IntakeDialog` (field order, range hints, focus on systolic, pressure pair `dir=ltr`, live body-mass index, out-of-range and diastolic messages with nothing sent, empty form, Arabic-Indic digits, timing control disabled without a value and *Random* by default, appointment and encounter targets, `null` for empty fields, Enter saves, server field errors keep the typed values, edit pre-fill, patient-file link in a new tab only with `patients:read`, Arabic); `IntakeValues`; `AppointmentIntakeSection` (nothing and no request without the right, skeleton, values or *No intake recorded*, *Record intake* per status and day, read-only when finished, values replaced after a save, load failure) plus one `AppointmentDialog` case in `Appointments.test`; `EncounterIntakeCard`; `Encounter` (the card inside `#step-complaint` above the complaint and loaded with the page, a save changes no step tick and no warning, *Complete visit* with no intake, read-only on a completed visit, assistant may record); `VisitSummaryCard` (*Intake* row with the line, the note or *Not recorded*, *Go to step* → Complaint); `FollowUps` (columns, *Overdue*, *No date*, *Booked* with its date, provider filter hidden for an own-scope user, chips, *Book follow-up* hand-off with today for a past or missing date, loading / empty / failed with *Retry*, pagination, Arabic, nav entry and route guard). One existing visit-page case was narrowed (a page-wide `/^Record/` button query is now scoped to the *Plan* step). **Not run by the agent**: the owner's quickstart walk T029 (no browser session; SC-001 and SC-003 timings are not measured) | Jest, Vitest, oxlint, tsc / vite build, `prisma migrate diff`, migration rehearsal | ✅ (walk pending) |
| **019 periodontal-charting (MVP v1.12), client half**: client 97 files / 924 tests, lint (no errors; the new files add only the codebase's usual React-compiler/fast-refresh warnings) and build green; the build shows `PerioExam`, `PerioCompare`, `metrics` and the `toothSideShapes` artwork as separate lazy chunks (main chunk unchanged in kind). Tests: `metrics` parity with the server fixture (`perio-reference.json`: summaries, compare, the 192-step probing path, entrances for all 32 teeth); `PerioEntryGrid` (grid/`dir=ltr`/cell labels/roving tab stop, patient-right-on-the-left with mesial toward the midline, digits advancing along the probing order across the midline and to the palatal side, skipped teeth passed over, `+2` = 12, Arabic-Indic digits, `B`/`S` on the last entered site without moving (by key position), `G` pass switch and `-1`, mobility/furcation 0–3 with no cells for missing entrances (8, the implant, lower molars only b/l), arrows/Home/End/`X`, one save per tooth when the cursor leaves it with only that tooth's changes, rejected save keeps values + Retry + succeeds, blur and `visibilitychange` flush, overwritten notice, previous-exam reference values, read-only ignores keys); `PerioGraph` (four rows, 16 columns in chart order, CEJ/gm/pocket lines through three sites, deep-site marks only at ≥ 5 mm, BOP/SUP dots, furcation grade, mobility, skipped fade, recession direction on upper and lower rows); `PerioSummary` (fixture figures, live label, dashes when unmeasured); `PerioExam` (load, 404, header edit, complete with confirm, reopen only for Owner/Admin, delete only for never-completed drafts, Compare + reference depths, read-only without write); `PerioCompare` (defaults to the two latest completed exams, only ≥ 2 mm flagged, summary deltas from the fixture, query-string picks); `PatientProfile` (section + bar entry only with `perio_chart:read`, *New exam* only with write, *Compare* enabled with two completed exams); `Encounter` (*New perio exam* creates with `encounter_id`, navigates, changes no step tick; hidden on a closed visit or without write). Server figures for 019 are in the server pass (commit `0e1889e`). | Vitest, oxlint, tsc/vite build | ✅ |
| **018 guided-visit (MVP v1.11)**: server 85 suites / 1352 tests, client 92 files / 872 tests, server + client lint (no new warnings) and client build green. `master` (with 017 and the v1.13 patient follow-up) was merged into the branch first — 018 had been cut before 017 merged; the one spec conflict was the version line. Server: plan list and patient plan list carry `encounter_id` (`plans.test`). Client: `StepBar` (nav/ol/li, `aria-current="step"` on one step, tick + hidden text, click, RTL), `useScrollSpy` (mocked observer, rootMargin, no-observer fallback, disconnect), `visitSteps` (every rule: drafts ignored, cancelled procedures ignored, another visit's condition ignored, reviewed counts, hidden steps dropped), `summaryWarnings` + `VisitSummaryCard` (every section and warning, no warnings on a closed visit, *Complete* only when allowed), `DentalChartSection` (`refreshKey` reloads in place keeping the selection, `onTeethChange`, `onPlanChange`), `PlanTeethDialog` (`encounter_id` on a new plan), visit page (sticky bar with six/five/four steps by permission, ticks for complaint/findings/procedures/chart/plan, scroll + focus on click, header *Dental chart* shortcut, inline chart with no dialog, *Treat* in place then in-place refresh with the tooth still selected, *Plan procedure*, *Mark chart reviewed* + Undo, read-only chart on a completed visit, follow-up card inside *Summary*, *Complete* from the summary saves notes first, assistant read-only summary). The three chart-modal tests were rewritten for the inline chart; other existing visit tests only changed location queries (the summary repeats content, so queries are scoped to a step or the header) | Jest, Vitest, oxlint, tsc/vite build | ✅ |
| **017 clinical-findings (MVP v1.10)**: server 85 suites / 1350 tests, client 85 files / 813 tests, server + client lint and build green. Server: the `clinical_findings` migration (3 enums, `clinical_catalog_items`, five `diagnoses` columns, `type` nullable, GIN trigram index, permission data step) — `prisma migrate diff` empty; **rehearsal** on a clone of the dev database rewound to its pre-017 state and re-migrated: the diagnoses count is unchanged (1, `kind = diagnosis`, `certainty NULL`, `type` kept), grants 133 → 143 as documented, boot seeding fills the organisation (289 entries) and a second boot adds nothing; the data step re-run from the migration file (idempotent, custom grants untouched). Catalogue: seed data (202 billable ICD-10-CM FY2026 K00–K14 codes checked against the CDC file, 28 symptoms, 28 signs, 31 chronic conditions; chart mapping per research R6), insert-only seeding (new organisation, boot, an edited seeded entry never overwritten), search (code prefix, English, every alef form, synonym, kind, ranking, ≤ 20, literal `%`/`_`, organisation isolation), most used (90 days, per kind, deleted/inactive/free text ignored), admin CRUD (seeded-field limits, code clash 409, both mappings 400, audit diff), **1,000-row search: slowest of 8 queries 39 ms (target 500 ms)**. Findings: kinds, certainty/type only on diagnoses, server-side catalogue snapshot, immutability, teeth validation, 409 on closed visits, chart mapping in responses, patient-timeline title. Chronic conditions: bilingual entry appended in one transaction (forced failure rolls both back), duplicate forms skipped, one audited patient update, cache cleared, doctor without `patients:update`, archived patient. Assistants: visibility of the branch's in-progress visits only, symptom/sign writes allowed, diagnosis/chronic/notes/procedures/complete/cancel refused, other doctors' visits stay 404. `requireAnyPermission`, the Arabic fold (server + client, same table), the §20 replay (`any` routes) and auth-matrix. Client: `Combobox` (keyboard, aria, debounce, stale drop, footer), findings card (search, pick, first-primary, one-click role/certainty with rollback, free text, chronic hint, groups, assistant kinds, teeth via the picker, *Add to chart* — condition, status, chart creation, missing teeth), `addToChart`, visit page (assistant view, alert refresh keeping drafts, remove confirm), admin catalogue page, profile timeline title (EN/AR) | Jest, Vitest, oxlint, tsc/vite build, `prisma migrate` | ✅ |
| **016 advanced-dental-chart (MVP v1.9)**: server 73 suites / 1192 tests, client 80 files / 739 tests, client lint and build green. Server: the `chart_style` preference (accepted, refused with a field error, `null` removes it, login payload, audited diff). Client: the artwork generator run on the nine upstream side-view templates (123 656 bytes, budget 160 000; templates 16, 17 and 46 have no milk-tooth art and use the 0.8-scaled fallback) and an integrity test; a Basic/Advanced contract suite; Advanced drawing tests (canal, post, implant fixture, cap, veneer, pontic, apex/pulp/neck/root/radix glyphs, impacted shift, planned layer, top-view surface click); layout tests; the section toggle and surface pre-fill; `initialSurfaces`; picker panel tests (one tooth, several teeth, Shift ranges, no request without `dental_chart:read` or without a chart); the three dialog wirings. The existing Basic tests pass unchanged. Bundle: the artwork is in its own 132 KB chunk (`AnatomicalChart-*.js`), absent from the main chunk. | Jest, Vitest, `npm run build` + grep of the built assets | ✅ |
| **015 workflow-power-tools**: server 73 suites / 1189 tests, client 71 files / 653 tests, server + client lint and build green, `workflow_power_tools` migration rehearsal clean (fresh deploy + upgrade) | Jest, Vitest, oxlint, tsc/vite build, `prisma migrate` | ✅ |
| **Workflow shortcuts (014, MVP v1.6)**: the 43 step items the audit assigns to 014 (patterns P1–P6), each cited in `spec.md`, a completed task and a test (43/43). Server: `users.preferences JSONB NOT NULL DEFAULT '{}'` (hand-written migration), `GET/PATCH /users/me/preferences` — self-service, known keys only (`last_booking_source`, `tooth_label_mode`, `chart_work_view`), `null` removes, unknown key/value → 400 per key, cleaned reads, one service-recorded audit entry per change (none for a no-op), every role may use it, user A never touches user B, `preferences` in the login payload and absent from admin user views; appointment payloads carry the patient's allergies, chronic conditions and medications. Client: kit `SegmentedControl` / `Chip` / `FileTrigger` (gallery, keyboard + RTL tests); preferences store (per account, coalesced saves, failure keeps the value, old browser keys migrated once); first invalid field focused after a refused save; header patient search; profile section bar; *New patient* on the dashboard; *Register and book*; *Book for this patient*; gender, role pills, timeline, severity, tooth status (saves on click), document category as one-click choices; visits *Today* / *In progress* chips; patient filters applied on change; Provider with the Doctor role; slug from the name; Follow-up for returning patients and the last source; Primary for the first diagnosis; today's visit and the only draft plan preselected; sign-in autofill hints, email carried to *Forgot password*, a new link from a refused reset, return to the page after a session expiry with the email filled in; follow-up date chips; *Add to waitlist* from booking; appointment alerts; *Check in* on today's blocks; *Record* planned items from the visit; document row *Download* / *Edit*; viewer *Previous* / *Next* and arrow keys; direct file picker (profile, tooth card, visit card, visit header); Shift-click tooth ranges; sticky visit header; selection card into view; branch rows; *Save and add another* (rooms with the next name/code, holidays, procedures, planned procedures); plans created with Phase 1 and inline *Add phase*; provider schedule from branch hours with *Copy to other open days*. **Migration rehearsed on the dev DB**: 4 users before and after, no NULL preferences, `prisma migrate diff` (migrations → schema against `clinic_system_shadow`, dev DB → schema) empty. **Walked live in Chrome on 2026-09-27** as the owner (EN, then AR — quickstart rows 1, 2, 6, 7, 9, 10, 11, 17, 18, 20): header search `0500001111` → Enter opens P-00001 (S008-4: 2 steps, target ≤ 2); section bar *Documents* scrolls there, bar pinned (S008-9: 1); the non-provider owner lands on all visits (chips off); Omar (completed visit) books as Follow-up, Sara (none) as New; FDI chosen on the chart is stored on the account (`GET /users/me/preferences` → `fdi`) and comes back after a fresh sign-in; a forced session expiry on Omar's profile → sign-in page with the email filled in → password + *Sign in* returns to Omar's profile (S005-2: 2, target ≤ 2) and the saved email is cleared; explicit sign-out leaves the email empty; *Add to waitlist* in a no-slot booking opens the waitlist form with Walk Test, the doctor and today (S007-7: 2, target ≤ 4 — not saved); branch titles read *Rooms — Riyadh Branch* and the row is marked current; the provider schedule marks the closed days, a new Sunday range starts 09:00–17:00 from the branch hours and *Copy to other open days* → *Apply* fills Monday (not saved); Arabic: header search, section bar and timeline chips translated and mirrored; no console errors. The owner's notation preference was reset afterwards | `server/tests/users/preferences.test.ts` (new), `tests/appointments/slots-booking` (alerts), `tests/architecture/auth-matrix` (2 routes); client: `test/ui/{SegmentedControl,Chip}`, `test/preferences/store`, `test/hooks/useFieldErrors`, `test/layout/HeaderPatientSearch`, `test/components/treatment-plans/PlanFormDialog` (new) and 014 cases in most page and component tests | ✅ (server 66 suites / 1089 tests, client 69 files / 562 tests) |
| **Audit bug fixes (013, MVP v1.5)**: all 50 bugs of `docs/audits/2026-09-27-step-audit.md` (B001-1…B012-7) and the four known issues K1–K4, each ID cited in `spec.md`, a completed task and at least one test (54/54). Server: `scheduled → checked_in` valid (the rest of the §8 table unchanged); `patients.phone_normalized` (E.164 with the branch country's dialling code; hand-written migration with a plpgsql `canonical_phone()` backfill that a parity test compares with `shared/phone.ts` for every supported country) — quick search, advanced search and duplicates match `0501234567` ↔ `+966 50 123 4567` ↔ `966-50-123-4567` and ignore phone matching below 6 digits; patient update keeps required fields required when present and re-normalises the phone; `POST /patients/search` no longer audited (K1); login payload `scopes`; a plan discount above the total → field error; phases ordered by `sort_order`; a room code held by an inactive room → `room_code_inactive`. Client: booking from the profile loads the doctor's slots, list view + *My schedule*, *Check in* on Scheduled, *Edit patient* page, notes kept through other saves and flushed by *Complete visit* / *Book follow-up* with a leave prompt, in-place table refreshes, provider-only visit actions, resume the in-progress visit, today's checked-in appointment on the profile, notation-aware tooth input (FDI 24 → Universal 12), the chart keeps the selected tooth after a save, chart type preset by age, the server's reason on refused status changes, cancel item / discount / phase move / patient filter on plans, the upload dialog keeps refused files with reasons and confirms successes, visit link from the chart, *Type*/*Teeth* columns, one documents refresh signal, role edits kept per role with *Save all* / *Discard* and a leave prompt, audit *Description* column + *History* / *User history* + URL filters, sign out of all devices, branch-settings fixes, toasts in the dialog top layer (K2), language toggle on sign-in, translated crash screen, `bg-white`/bare `shadow` rejected by the token guard, «التهاب دواعم السن» (K3), the K4 doctor-lock test rewritten. **Migration rehearsed on the dev DB**: 2 patients / 1 branch before and after, 0 NULL `phone_normalized`, `prisma migrate diff` (migrations → schema against `clinic_system_shadow`, and dev DB → schema) shows no difference. **Walked live in Chrome on 2026-09-27** as the owner (EN, then AR — quickstart steps 1–4, 8 (owner), 9 (list), 10 (owner), 11, 12, 13): profile → *Book appointment* lists the doctor's slots with no re-pick (S007-2: 3 steps, target ≤ 6); APT-00002 booked Scheduled → *Check in* → Checked-in, the toast shown above the open dialog; P-00003 registered with `+966 50 123 4567` is found by `0501234567`, `966501234567`, `050-123-4567` and by the duplicate check; *Edit patient* adds an allergy (the banner updates) and the Audit log holds one create + one update with the field diff and no entries for the searches; *History* on that entry opens the patient's trail in 1 click with the filter in the URL (S004-2: target ≤ 1); the owner sees no *Start visit* / *Walk-in visit*; Roles: two roles edited → both marked "(unsaved)", *Save all changes*, leaving prompts (discarded, nothing saved); the main-branch box is locked with the hint; *Cancel item* confirmation on the accepted plan (not confirmed); *Plan discount* in the draft plan's edit dialog; *View all plans* → the list filtered to the patient; sign-in toggle → RTL Arabic; Arabic list view, the condition list shows «التهاب دواعم السن», the sign-out-everywhere confirmation; no console errors | `tests/patients/phone.test.ts` (new), extended `tests/patients/timeline-duplicates`, `modules/patient`, `audit/middleware`, `appointments/transitions`, `rbac/middleware`, `treatment-plans/items`, `modules/branch-settings`; client: new `pages/EditPatient`, `components/{patients,appointments/AppointmentList,dental/ToothNumberInput,UnsavedChangesPrompt}` and `hooks/useToothLabelMode` tests, 013 cases in most page tests | ✅ (server 65 suites / 1077 tests, client 62 files / 460 tests) |
| **Documents (§16 v1.4, 012)**: upload (JPEG/PNG/PDF/DICOM/TIFF) accepted or refused by the file's own bytes, never the client's name/declared type — a renamed executable and a GIF/DOCX are refused, exactly `MAX_FILE_SIZE` bytes accepted and `+1` refused (413) while streaming, empty file refused, no row/file left behind on any refusal or a forced repository failure (FR-006); teeth only on X-ray/photo, sorted/unique, invalid numbers refused; `is_private` settable only by providers/Owner-Admin, refused otherwise; receptionist uploads without read access; any patient status (active/inactive/deceased) accepted, cross-organisation patient 404; folder parts and `..` stripped from the file name, Arabic names round-tripped (multipart's latin1 header decoded back to UTF-8); list/detail/download scoped to the caller's organisation and spanning every branch (FR-013), pagination capped at 100, category/archived/tooth/encounter filters; download byte-identical with `nosniff`/`no-store`/CSP-sandbox headers, `inline` only for JPEG/PNG/PDF, RFC 5987 `filename*=UTF-8''…` for non-ASCII names, a missing stored file → 404 + one `logger.error`; **privacy (SC-004)**: a private document is invisible in lists, totals, detail, download, the timeline and the tooth filter to everyone except providers and Owner/Admin (404, never 403); update ignores `patient_id`/`file_name`/`mime_type`/`uploaded_by`/`archived_at`, moving off X-ray/photo without sending teeth clears them, refused on an archived document (409); **archive/restore state machine** in both directions incl. every refused edge (archive twice, restore an active document, edit an archived one) and the uploader-or-Owner/Admin rule (a different doctor/assistant 403, admin/owner may archive anyone's upload), receptionist refused on both even as the uploader; encounter link requires the same patient and a non-cancelled visit, linking/unlinking never writes the encounter row; timeline items (`timeline.document`, category as status, archived excluded, private gated, no `document` type for a caller without `documents:read`); tooth filter returns X-rays/photos tagged with that tooth, not others, not archived; §20 matrix replayed for the 7 new routes (owner/admin/doctor/assistant pass, receptionist upload-only, accountant refused) with per-role ownership fixtures for PUT/DELETE/restore; every write and every `GET /:id`/`/download` audited (create/update/delete-with-diff/read), lists never audited, `file_path` never in a payload or a diff; a 200-document list answers well under 2000 ms | `tests/documents/*` (signature, storage, upload, read, privacy, update, archive, encounter-link, timeline, audit), `tests/rbac/matrix.test.ts`, `tests/architecture/auth-matrix.test.ts` | ✅ |
| **Treatment plans (§11, 011)**: draft plans build phases/items with price rounding and discount bound; present/accept/cancel state machine incl. every valid/invalid transition and the accepted→in_progress→completed auto-advance and its v1.3 correction back to in_progress; change control by plan status × role (research R6: header/notes/provider/schedule/content/prices/removeItem/removePhase groups) with the exact refusal (`plan_change_needs_approval` 403 vs `plan_prices_locked`/`plan_not_editable` 409); linking a visit procedure to a planned item (new/changed/cleared/unchanged link branches), auto-completion and reconcile on procedure save/cancel and on encounter cancel, `dental.kind` fallback order; patient plan list (US4 ordering) and linkable-plans query for the encounter picker; the odontogram planned layer (dashed ring/fill/pontic/extraction/marker, missing-tooth rules, bridge connectors, Existing/Planned/Both view, legend, `treatment_plans:read` gating) and its `plannedWorkOf`/`plannedBridgeConnectors` unit tests; **amendment (US6)**: amend copies open items only (no `scheduled_date`), refuses a second pending amendment, accepting it closes the original (completed if ≥1 item was finished, else cancelled with discount clamp), `superseded_items`/`amended_by`/`amends` stay correct even when the original was closed by something else meanwhile, only an approver may cancel a superseded copy; **bulk tooth planning (US7, FR-027)**: one whole-tooth item per selected tooth, all-or-nothing, draft-only, one audit record per item; §20 matrix replayed for the 17 new routes across all six roles; SC-007 performance (5 phases × 10 items answered well under 2000 ms in one aggregate query) | `tests/treatment-plans/*` (plans, lifecycle, state-machine, items, chart, link, timeline, amend, bulk), `tests/rbac/matrix.test.ts`, `tests/dental/registry.test.ts` | ✅ (879 server tests total) |
| Server — auth, organization, branch, room, working-hours, holiday, appointment, waitlist, provider, user, role, patient, permission, audit, encounter, service, dental, treatment-plan, document modules | Jest + Supertest against a real isolated `clinic_system_test` database (auto-created & migrated) + Redis DB 1 | 66 suites / 1089 tests |
| **Dental chart (§10, 010)**: first encounter auto-creates an adult chart (32 present teeth) or a child chart (20 deciduous) under 12, walk-in race of ten concurrent encounters yields exactly one chart; manual init 201/409 with `dental_chart_id`; child↔adult switch adds the missing dentition and keeps history; tooth status/notes update and touch the chart; conditions: surface validation against tooth anatomy (I only on incisors/canines, O only on premolars/molars), duplicate surfaces collapsed, encounter link requires same patient + `in_progress`, every `CONDITION_TRANSITIONS` edge, `resolved_at` set/cleared on entering/leaving `treated`; procedures: tooth-linked writes reconcile a `tooth_procedures` row (material/shade/surfaces), deciduous teeth added on demand, moving/clearing the tooth number moves/soft-removes the row, `resolves_condition_ids` treats the listed conditions and requires `dental_chart:write`, a forced hook failure still returns 201 and self-heals on the next write; exactly one audit entry per chart creation on both the manual and hook paths; §20 matrix replayed for the 8 dental routes across all six roles | `tests/dental/*`, `tests/rbac/matrix.test.ts` | ✅ |
| **Dental chart amendment A (FR-030/FR-031, MVP spec v1.2)**: `POST /dental-charts/:id/conditions/bulk` adds one active whole-tooth condition per tooth (linked to the open encounter, chart time moved), collapses duplicate ids, exactly one `create tooth_condition` audit entry per created condition (description `bulk:<chart id>`; the generic middleware skips the route); 400 field errors for 0 / > 52 ids, non-uuids, a missing type; all-or-nothing — one tooth of another chart → 404 and nothing written (SC-009); foreign-organisation chart 404; encounter not in progress for this patient → 400 with nothing written; inactive patient 409; the 11 v1.2 condition types accepted on single and bulk writes, unknown types still 400; §20 matrix replays the bulk route for all six roles | `tests/dental/conditions-bulk.test.ts`, `tests/dental/conditions.test.ts`, `tests/rbac/matrix.test.ts` | ✅ |
| **Dental chart amendment B (FR-032–FR-040, MVP spec v1.2)**: every tooth procedure carries a `DentalProcedureKind` — `dental.kind`, else the service's new `dental_kind`, else `other`; an edit without a kind keeps it, with one replaces it, and an entry first created by adding a tooth number follows the recording rule; a request without a `dental` object (e.g. a status-only cancel) now keeps kind/material/shade/notes instead of wiping them; unknown kind → 400 on `dental.kind`, nothing written; the teeth list returns each tooth's existing work `procedures: [{ id, kind, surfaces }]` (cancelled and cleared entries excluded, `procedure_count` = its length); history and procedure responses carry `kind`; `GET /services` returns `dental_kind`. §10 rule 8: an extraction → `missing`, an implant → `implant`, one `update tooth_record` audit entry with `changes.status` before/after, chart time moved; nothing written when the status already matches; applies to the tooth a procedure moves to or is re-kinded on (the tooth it left untouched); never reverted by cancel/move; a notes-only re-save after a manual correction does not re-apply; other kinds never change a status; still applies when the patient went inactive during the open visit. Migration `dental_procedure_kinds` rehearsed on the dev DB: 8 services / 1 tooth procedure / 104 teeth before and after, tooth statuses unchanged, the six default dental services mapped, `prisma migrate diff` against the shadow DB = no difference; `npm run seed` twice → 12 services, no duplicates | `tests/dental/procedure-kinds.test.ts`, `tests/dental/status-rule.test.ts` (existing `procedures.test.ts` unchanged and green) | ✅ |
| **Encounters (§9)**: open a visit from a checked-in/in-progress appointment (moves it to `in_progress`) or as a walk-in; refuses a non-ready appointment, a duplicate active encounter (409 with `encounter_id`), a patient/appointment mismatch, an inactive patient; provider-only gate (403 `providers_only`) fires before any permission-shaped check; a doctor's own-scope read of a colleague's appointment/encounter 404s, the owner may act on any; diagnoses (CRUD + soft delete) and procedures (price snapshot from the service catalogue, live total, discount bound, tooth number/surface validation, cancel instead of delete) only write against an `in_progress` encounter; complete sets `end_time`, completes the appointment and `patients.last_visit_date` (warns instead of failing if the appointment was cancelled/no-show meanwhile); cancel/reopen (reopen is full-scope only); ten concurrent creations get ten distinct `ENC-` numbers; own-scope listing/pagination/filters; `GET /services` branch-scoped; the encounter timeline source and patient-cache invalidation | `tests/encounters/*` | ✅ |
| **Patient timeline, duplicates, numbering (§7)**: unified timeline aggregating appointments + audit entries newest-first, filterable by type; duplicate detection by phone + first/last name (case-insensitive, phone normalised, inactive included), non-blocking `possible_duplicates` on create; sequence-safe per-organisation patient numbering under concurrency, prefix configurable per organisation; advanced search filters (tags/gender/status/city/referral source/age range) with pagination; minor patients require an emergency contact; profile/search cache invalidated on patient and appointment writes | `tests/patients/timeline-duplicates.test.ts` | ✅ |
| **Appointments (§8)**: exact slot lists; APT numbering; end time from service/slot duration; refusals for past/closed/outside schedule/holiday (incl. recurring); provider double booking (409) with owner/admin override and 403 for others; room capacity; every valid/invalid transition; cancel reason + who; no-show counter and patient flag; reschedule linkage; optimistic locking; doctors see only their own; calendar day/week grouping; waitlist lifecycle + expiry; provider schedules validated against branch hours, self-edit allowed | `tests/appointments/*` | ✅ |
| **Branch settings (§5)**: rooms CRUD with unique codes and soft delete; working-hours overlap/order/break rules; holidays unique per date; every role reads, only Owner/Admin write; cross-tenant 404; single main branch (promote/demote rules); branch in use cannot be deactivated; DB unique branch code | `tests/modules/branch-settings.test.ts` | ✅ |
| **Sessions (§6)**: login returns a 15-min JWT + refresh token; refresh rotates and rejects reuse; logout single/all; deactivated user cannot refresh; 5 failures → 423 (en + ar message with minutes), success resets the counter, unknown emails stay 401; forgot-password mails a single-use 60-min link (memory outbox), reset changes the password, revokes every session and burns the token | `tests/auth/*` | ✅ |
| **Audit trail (§17)**: create/update/delete/login/logout/read entries with exact before/after diffs, no password fields, nothing on 4xx, asynchronous persistence through the BullMQ worker; endpoints filter/paginate/scope by organisation and are Owner/Admin only; `UPDATE`/`DELETE` on `audit_logs` refused by the DB trigger | `tests/audit/*` | ✅ |
| **Spec §20 matrix**: all six system roles × every guarded route answer exactly as the table says (108 cases); deactivated user → 401 on the next request; role/grant changes apply without re-login; owner rails (last owner, owner grants immutable, only owners grant owner); cross-tenant ids → 404 | `tests/rbac/*` | ✅ |
| Ten tables renamed to snake_case plural in place — dev DB row counts identical before/after (`1/1/1/1/0/0`), `prisma migrate diff` = no drift, seed provisioned 39 permissions × 6 roles, live boot + login returns `roles: [owner]` + 39 permissions | migration rehearsal on the dev DB + live probe on port 5055 | ✅ |
| Envelope on every response; 401 on every registered route without a token; localised validation errors (en + ar); 404 / JSON-parse / 500 handling; no stack leak in production | module suites + `auth-matrix`, `envelope`, `error` tests | ✅ |
| Layering (Prisma only in repositories), migration history present, `db push` removed, en/ar parity, `JWT_SECRET` mandatory, test-DB isolation guard | architecture / config tests | ✅ |
| Typed enums reject bad values at the DB; the conversion migration aborts on bad data and preserves rows | `enums.test` + full scratch-database rehearsal | ✅ |
| Baseline adopted on the dev DB with zero drift and zero data change | `prisma migrate diff` = "No difference detected"; row counts before/after | ✅ |
| Built server boots from a runtime-only install (`npm ci --omit=dev`) and answers `/health` + Arabic 401 | live probe of `dist/server.js` | ✅ |
| **Documents UI (012)**: `FilePicker` primitive (hidden `<input type=file>` opened by a Button + a drop zone, reset after each pick, gallery entry); `DocumentUploadDialog` (up to 20 files queued two at a time, per-file title/progress/result, *Retry failed*, client pre-checks for oversize/unsupported extension before any request, teeth picker only for X-ray/photo, *Private* only when `canSeePrivate`, an optional *Visit* picker hidden when pre-linked or the caller cannot read encounters); `DocumentViewer` (`<img>`/`<iframe>` from an object URL for JPEG/PNG/PDF, a download notice for TIFF/DICOM, revokes the object URL on close, *Download* via a temporary anchor, *Edit*/*Archive*/*Restore* gated on the same helpers the server enforces, archive asks for confirmation inside the modal footer); `DocumentEditDialog`; `PatientDocumentsSection` (list, category filter, *Show archived*, pagination, upload-only users see just the action + a note); `EncounterDocumentsCard` (pre-linked upload, hidden on a cancelled visit); `ToothDocumentsCard` (one tooth selected, *Upload X-ray or photo* pre-tagged); a `document` patient-timeline item with a translated category badge and an *Open* action | `test/ui/FilePicker.test.tsx`, `test/components/documents/*`, extended `test/pages/{PatientProfile,Encounter}.test.tsx`, `test/components/dental/DentalChartSection.test.tsx` | ✅ |
| **Treatment plans UI (011)**: the treatment-plans list and detail pages (create/present/accept/cancel, phase and item dialogs, price-lock hints, approval hints, scheduling, completing an item); *Amend* action with confirm, "Amends TP-…"/"Amended by TP-…" links, the superseded-items warning with an approver-only *Cancel item* shortcut; the odontogram planned layer (dashed crown/fill/pontic/extraction/marker, missing-tooth rules, dashed bridge connectors, Existing/Planned/Both selector persisted per device with a corrupt-value fallback, `Planned` legend entry gated on `treatment_plans:read`); the tooth panel's *Planned work* card (plan link, kind, surfaces, status, scheduled date); *Plan procedure* on the multi-select selection card (gated on `allowPlan` + `treatment_plans:write`) and `PlanTeethDialog` (new/existing plan, new/existing phase, chains create → add phase → bulk add, and a failed bulk call keeps ids for a one-shot retry) | `test/pages/{TreatmentPlan,TreatmentPlans}.test.tsx`, `test/components/dental/{Odontogram,work,DentalChartSection,ToothPanel,SelectionCard}.test.tsx`, `test/components/treatment-plans/PlanTeethDialog.test.tsx` | ✅ (298 client tests total) |
| Client — kit, pages, shell, API client, locales | Vitest + React Testing Library (jsdom) | 69 files / 562 tests |
| **Dental chart UI (010)**: occlusal-view odontogram ported from react-odontogram (MIT) — anatomical crowns in four mirrored quadrants, deciduous inner ring on mixed charts and a compact arch for child charts; renders 32 (adult) / 20 (child) / 52 (mixed) teeth with Universal or FDI labels, per-surface colouring of active/monitoring conditions oriented along the arch (e.g. caries on M+O colours exactly those two regions), missing/implant/impacted styling, procedure markers and a legend; keyboard (Enter) selection, `dir="ltr"` regardless of app language; tooth panel status/notes edit, conditions table with a per-row status select for writers; *Initialise chart* empty state and a read-only notice gated by `dental_chart:write`; patient profile shows the section only for `dental_chart:read`, hides it entirely otherwise; the *Dental chart* modal on the encounter page loads the same section scoped to the encounter's patient. **Amendment (FR-024/FR-025)**: surfaces are picked on the tooth's own crown drawing (enlarged, B on top, L at the bottom, M toward the midline exactly as on the chart — right for quadrants 1/4, left for 2/3), click/Enter/Space toggles a zone, an explicit *Whole tooth* button (empty list), a live summary (Arabic list separator `،`), faint danger/warning tints for the tooth's other open conditions; used by *Add condition*, the procedure form (appears once a valid tooth number is entered; changing the tooth keeps only surfaces valid for the new tooth) and a new per-row *Edit* action that updates surfaces/severity/description (condition type locked). Walked live in Arabic on the dev DB: add M+O on tooth 14 → chart colours M and O; edit → D only, chart follows; tooth 3 shows M on the right; tint shows D on the next *Add*; procedure form 8 → M+I, switch to 14 drops I and keeps M | `test/components/dental/*` (incl. `SurfacePicker`, `ConditionDialog`), extended `test/pages/{PatientProfile,Encounter}.test.tsx` | ✅ |
| **Dental chart UI amendment A (FR-026–FR-031)**: Palmer label mode (quadrant brackets, deciduous A–E, all 52 labels distinct, `dir="ltr"` in Arabic) in a three-way label select remembered on the device; whole-mouth summary (present / missing / implants / impacted-unerupted / teeth with open findings, open findings by type — counts teeth, ignores treated); multi-select (Ctrl/Cmd+click, Ctrl/Cmd+Enter) with the selection card; eight quick filters that intersect and skip missing teeth, on both dentitions of a mixed chart; *Add condition to selected* → bulk endpoint, hidden for readers; 17 condition types in the condition select. **Walked live on 2026-09-23** (dev DB, patient P-00001's mixed chart, EN then AR — quickstart 13–18): Palmer shows `6┘`/`└6`/`┌6`/`6┐` on teeth 3/14/19/30 and `A┘` on 51, survives a reload, brackets unmirrored in Arabic; summary matched the data (51 present, 1 missing, 2 open, *Caries · 2*), a caries set to treated → *Caries · 1* and a tooth set to implant → *Implants 1* without a reload; Ctrl-click 3/14/30 → card with 3, Ctrl-click 14 → 2, Ctrl+Enter on 14 → 3; in the ENC-00001 modal *Lower* + *Anterior* → 12 teeth (22–27 plus the six deciduous lower anteriors, as FR-028 specifies for a mixed chart), bulk *Calculus* mild → 12 conditions linked to the visit, selection cleared, 12 new audit entries; bulk request with one tooth of Omar Child's chart → 404, nothing written on either chart; *Abfraction* on surface B of tooth 12 colours B; all 17 types listed in English and Arabic; no console errors | `test/components/dental/{DentalChartSection,labels,summary}.test.*`, extended `Odontogram`/`ConditionDialog` tests | ✅ |
| **Dental chart UI amendment B (FR-032–FR-038)**: procedure dialog *Kind of work* picker (13 kinds) once a valid tooth is typed, pre-filled from the service like name/price, extraction/implant hint, `dental.kind` always sent with a tooth; tooth history *Kind* column; odontogram draws existing work in the crown's own frame — grey restoration fill on the recorded surfaces (whole crown when none) **under** the red/amber findings, crown ring (crown, implant, bridge units — pontic included per MVP §10), buccal veneer arc, pulp circle (root canal, post & core), solid pontic without the missing cross, bridge connectors across the contact points of neighbouring same-arch, same-dentition units; generic blue dot only for work with no drawing; on a missing tooth only a pontic; legend + tooltip kinds; summary *Existing work* chips per kind (teeth counted). **Walked live on 2026-09-23** (dev DB, P-00001, quickstart 19–25, EN then AR): `GET /services` kinds and the 4 new services; dialog Filling → Crown → Other → Filling as the service changes, saved with M+O + composite → kind *filling*; crown on 3, root canal on 18, veneer on 8, bridge 29 (abutment) / 30 (pontic, missing) / 31 (abutment), *other* on 6, extraction on 2 — DOM + visual: ring on 3, pulp on 18, arc on 8, grey M+O under the red caries on 14, blue dot only on 6, cross on 2, pontic + ring on 30, connectors 31–30 and 30–29; summary *Bridge abutment · 2, Filling · 1, Crown · 1, Veneer · 1, Root canal · 1, Bridge pontic · 1*; extraction → tooth 2 missing with one audit entry present→missing, cancel kept it missing and the kind, manual reset + notes re-save stayed present, *Dental implant* → implant; Arabic: picker, 13 kinds, hint, legend, tooltips and summary translated, chart LTR; no console errors. **Found and fixed in the walk-through**: connectors first drawn under the crowns were invisible (neighbouring crowns touch) — now a bar across the contact point, on top | `test/components/dental/work.test.ts` (new), extended `Odontogram`, `summary`, `DentalChartSection`, `pages/Encounter` tests | ✅ |
| **Visits (encounters, 009)**: the clinical *Encounter* page (patient alert banner, notes with explicit save, diagnoses/procedures tables + dialogs, follow-up card with *Book follow-up*, action bar gated by permission/status, read-only once not `in_progress`); the *Visits* list (status/date filters, pagination); *Start visit* from the appointment dialog and *New encounter* on the patient profile both navigate to the created visit; procedure dialog pre-fills name/price from the service catalogue with a live total and inline field errors; timeline `encounter` items link to the visit; Arabic | page tests | ✅ |
| Patient profile: alerts (allergies/chronic/medications), repeat no-show warning, financial summary card, quick actions (book appointment preselects the patient in the Appointments booking dialog), filterable unified timeline; registration form: duplicate warning debounced on phone/first/last name (non-blocking), emergency contact, allergies/chronic/medications/tags; patients list: gender/status/tags filters + pagination over `POST /patients/search`; organisation prefix field | page tests | ✅ |
| Appointments page: day grid columns per provider with status blocks and no-show warning, week view + navigation, booking dialog (patient search → slot chips → submit), server conflict shown in dialog, check-in and cancel actions, doctor locked to own calendar, Arabic; Waitlist page (list, transitions, add, remove, errors, Arabic); provider schedule dialog (load/add/save, per-entry server error) | page tests | ✅ |
| Branch settings page: branches/rooms/hours/holidays render, room + holiday creation, hours dialog with inline overlap error, holiday delete confirm, branch switch + main flag edit, readers see no write controls, Arabic | page tests | ✅ |
| Silent refresh: one refresh for three concurrent 401s, all retried with the new token, failed refresh clears the session and fires `auth:session-expired`; sign-out calls the API; forgot/reset pages (mismatch, server errors, invalid link, Arabic, success notice on login) | `test/api/refresh.test.ts`, page tests | ✅ |
| Audit log page: list, filters → API params, pagination, expandable field diffs, empty state, Arabic | page tests | ✅ |
| Role picker + *Edit roles* dialog on Users, Roles page matrix (owner read-only, qualifier selects, save full grant list, create/delete custom role, Arabic), permission-aware sidebar, `RequirePermission` redirect, *Add patient* hidden for doctors | page/hook tests | ✅ |
| The four original page tests (Login, AddPatient, PatientsList, PatientProfile) unchanged by the redesign | `git diff` vs feature 001 = identical | ✅ |
| Token-only styling; gallery lists every component and renders in en + ar; no raw `<input>/<button>` outside the kit; no hard-coded English in pages | guard tests | ✅ |
| Modal (Escape, backdrop, focus), Toast (max 5, auto-dismiss), Pagination, Toggle, AdminUsers modal flow, AppShell active route + RTL flip | component / page tests | ✅ |
| Cairo: 4 same-origin `font/ttf` files, 2 preloads, no third-party font service; built CSS carries the tokens | `vite preview` + HTTP probes | ✅ |
| `VITE_API_URL` baked into the bundle, `localhost:5000` absent | custom-URL build | ✅ |

## 4. To be tested manually by the owner (no browser was available to the agent)

Open **http://localhost:5173**, sign in as `admin@clinic.com` / `password123`.

| # | Check | Where |
|---|---|---|
| M28 | **Front-desk intake (020)** — walk `specs/020-front-desk-intake/quickstart.md` steps 1–10 in **EN, then steps 1–4 and 8 in AR** (T029; **not done by the agent**). Needs the seeded owner plus a doctor, an assistant, a receptionist and an accountant in one branch, and one active patient. As the receptionist: book the patient for today, check in, open the appointment → *Record intake*, type all nine values and save — **time it (SC-001: under 90 s)**; the *Intake* section shows the values with units and the body-mass index; edit with a pulse of 900 and then a diastolic above the systolic (each field shows its message with the range, nothing is saved); `/encounters` and a visit URL send you to the dashboard. As the doctor: start the visit from the appointment — *Complaint* shows the *Intake* card with the same values and no extra click, *Summary* has an *Intake* row with *Go to step*; edit the temperature in the visit, then as the receptionist correct the weight from the appointment (each side sees the other's change after a reload; *Audit log* shows one `visit_intake` create and two updates with old and new values, and no appointment update). A walk-in visit from the patient file: record the intake in *Complaint* as the doctor, edit it as the assistant; no step is ticked by it and no warning mentions it. Complete the first visit with *Follow-up needed* and a date next week: the intake is read-only in the visit and on the appointment. As the receptionist open *Follow-ups*: the row shows provider, date, note and *Not booked*, with no diagnosis or visit note; *Book follow-up* → a slot → *Book* — **count the clicks (SC-003: 3)**; the row then shows *Booked* with the date and disappears with *Not booked* on. The doctor sees only their own rows; the assistant and the accountant have no nav entry and `/follow-ups` redirects. In the intake dialog follow *Patient file*, add an allergy in the new tab, return: the typed values are still there. Also look at: the intake dialog opening **on top of** the appointment dialog (one dialog inside another), the blood-pressure pair staying left-to-right in Arabic, Arabic-Indic digits typed into the fields, and the Hijri dates of the *Follow-ups* table in Arabic | Appointments → an appointment; a visit's *Complaint* and *Summary*; *Follow-ups* |
| M27 | **Periodontal charting (019)** — walk `specs/019-periodontal-charting/quickstart.md` steps 1–9 in **EN and AR** (T026). Needs an adult patient whose chart has Universal 1 and 17 (FDI 18 and 38) missing and Universal 30 (FDI 46) as an implant; labels follow your tooth-notation preference. As a doctor: profile → *Periodontal* → *New exam* (1 and 17 skipped, 30 has no furcation cells); type the whole upper buccal side with the keyboard only (distal → mesial toward the midline, `+2` = 12, `b` / `s`, `g` then `2` and `-1`, mobility and furcation digits, Arabic-Indic digits, and on the Arabic layout ذ / س for `b` / `s`); close the tab mid-arch and reopen (moved-past teeth are kept); go offline (a tooth shows *save failed* with *Retry*); graph and summary against a hand count; *Complete* (read-only, timeline entry); doctor has no *Reopen*, admin reopens and completes again (audit shows the old summary); a second completed exam then *Compare* (≥ 2 mm flagged, faint reference depths on a third draft); assistant can start/type/complete but not reopen; *New perio exam* in an open visit's *Chart* step; the grid and graph stay left-to-right in Arabic. Also record the two timings of T025 (page open < 2 s, tooth save < 1 s) | Patient profile, visit, `/patients/:id/perio/:examId` |
| M26 | **Clinical findings (017)** — walk `specs/017-clinical-findings/quickstart.md` steps 1–9 in **EN and AR** (T032): Admin → *Clinical catalogue* (browse, add a clinic entry, correct a seeded Arabic name, deactivate), a visit → search "K02", "caries", "تسوس", "أسنان"/"اسنان"/"إسنان", pick a code (first diagnosis starts Primary), change role and certainty in one click, add a symptom, a sign and a chronic condition ("Type 2 diabetes" — check the patient's alert banner and profile show the bilingual entry), *Pick on chart* for two teeth then *Add to chart*, sign in as an **assistant** (only symptoms/signs, no notes/procedures/complete), complete the visit and read its title on the patient timeline. **Also T031**: review the ~340 Arabic names and synonyms in `server/src/modules/clinical-catalog/clinical-catalog.seed.ts` (drafted by the agent, English titles are verbatim CDC) — corrections can be made in the admin page per clinic or in the seed file for new organisations. The agent did not use a browser. | Admin → Clinical catalogue; Visits |
| M25 | **Advanced dental chart (016)** — walk `specs/016-advanced-dental-chart/quickstart.md` steps 1–12 in **EN and AR** (T043): the agent saw the chart render in Chrome once (a temporary preview, since removed) and did not walk the flows. Also T042: with a 52-tooth mixed chart open the React Profiler and confirm a tooth click commits in under 100 ms and Advanced appears within 1 s of switching (SC-006, not measured). Check the artwork looks right on every tooth in both dentitions (the mirror rule uses each template's recorded mesial side). | Patient profile → Dental chart; visit → Add procedure → *Pick on chart* |
| M24 | **Workflow power tools (015)** — walk the whole `specs/015-workflow-power-tools/quickstart.md` (T044) in **EN and AR**: the Chrome extension was not connected, so the agent could not walk it. Drag-to-reschedule, the tooth image marker and touch behaviour need a real browser/device. | Appointments, Waitlist, Admin → Branch settings / Roles, Dental chart, Treatment plan, Documents, Reset password |
| M23 | **Workflow shortcuts (014)** — `specs/014-workflow-shortcuts/quickstart.md` rows the agent could not walk: rows 3–4 (*Register and book*, *Book for this patient* — they create records), row 5 (tooth status on click — toast, the tooth stays selected, one audit entry), rows 8 and 14 **as a doctor** (a first diagnosis starts Primary; *Record* on an open planned item in a visit links it), rows 12–13 **during opening hours** (the appointment dialog's allergy alerts and *Open profile*; *Check in* on a Scheduled block of today — the walk ran after closing time, so no slot was bookable), rows 15–16 (document row *Download*, viewer arrows, *Upload document* opening the picker, Shift-click teeth 13–15, today's visit preselected — needs local files), row 17's *Save and add another* for Chair 1…5 (creates rooms) and row 19 (a new plan starts with Phase 1, inline *Add phase*). Also as a provider: the Visits page opens on *Today* + *In progress*. Check on a second browser that the booking source you last chose is preselected there. Count the steps against the targets in the quickstart | Patient profile, Appointments, Encounter, Treatment plans, Branch settings |
| M22 | **Audit bug fixes (013)** — the agent walked the owner steps (see §3) but has no password for the doctor or receptionist accounts, so check these in `specs/013-audit-bug-fixes/quickstart.md`: **as a doctor** — step 5 (type visit notes, add a diagnosis: the notes are still there; *Complete visit*, reload: saved; type notes on a new visit and click *Back*: the *Stay / Leave* prompt), step 6 (chart labels FDI → *Add procedure*, type `24`: hint "Upper left first premolar", saved on FDI 24), step 8 (the profile of a patient checked in to you today shows "Checked in HH:MM · Dr …" with *Start visit* — APT-00002, Sara Patient with Test Dentist at 14:00 on 2026-09-27, was left checked in for this), S009-6 (an in-progress appointment → *Start visit* opens the existing visit: target ≤ 2 steps), step 9 (*My schedule*), step 10 (no *Cancel item*, no phase *Edit* / *Move* on an accepted plan); **uploads** — step 7 (a JPEG with a renamed `.exe` and a 25 MB file: the dialog stays open, *Retry failed* is not offered for those two; as the receptionist, a consent-form upload shows a toast naming it); a room delete → *Show inactive* → *Reactivate* (the dev DB had no inactive room to try it on); a branch with an Arabic name shows it in the selector. Walk data left behind: patient P-00003 "Walk Test" and APT-00002 | Patient profile, Encounter, Appointments, Treatment plans, Branch settings |
| M21 | **Documents (012)** — walk through `specs/012-documents/quickstart.md` scenarios 1–13: upload a JPEG X-ray tagged with teeth 13–15, a PDF and a real DICOM/TIFF sample if you have one (the agent only had synthetic signature bytes — check a real scanner/PACS export opens/downloads correctly); time SC-001 (upload+categorise+tag under 1 minute, 8 photos under 2 minutes); a 25 MB file (413), a Word file and a renamed `.exe` (both refused); upload a consent form as the receptionist (no read access) and confirm they cannot see it in the list; open a 10 MB image preview and time it (SC-006, under 5 s on the clinic network); an Arabic file name — check the browser's save-as dialog shows it correctly on download; private toggle as a doctor vs. assistant; edit, archive, restore; attach a document from the visit page; the dental chart's tooth documents card; the timeline item; Arabic throughout | Patient profile → Documents / Dental chart, Encounter |
| M1 | Overall look: Cairo everywhere, blue primary, radii/shadows match the reference; sidebar ≈264 px, header ≈64 px | any screen, DevTools ruler |
| M2 | Switch to **العربية**: sidebar on the right, active bar on the inner edge, numbers/phones stay LTR, nothing clipped | header toggle |
| M3 | Every primitive in every variant, in both languages | `/dev/gallery` |
| M4 | Modal: Tab stays inside, Esc closes, backdrop click closes, focus returns to "Add user"; toasts stack bottom-end (right in EN, left in AR) | Gallery + Admin → Users |
| M5 | Real flows: register a patient (empty phone → inline error + banner), search, open profile; add a user with a weak password (inline error inside the modal) then a strong one (toast + table refresh); save organisation | Patients, Admin |
| M6 | Resize to ~1024 px: stats grid → 2 per row, patients table scrolls inside its card | Dashboard, Patients |
| M7 | Keyboard: Tab through a page — blue focus ring on every control | any screen |
| M8 | OS "reduce motion" on → reload: no ticket-print animation | Login |
| M9 | DevTools → Network, filter "font": exactly 4 files from localhost, none external; go offline → app still renders in the fallback font | Login |
| M20 | **Treatment plans (011)** — walk through `specs/011-treatment-plans/quickstart.md` scenarios 1–9: build a draft plan with two phases and a discounted item (SC-001: build and present within ~3 minutes — time it), present/accept (doctor blocked with the approval hint, owner add allowed, prices lock after acceptance), a visit procedure linked to a planned item auto-completes it and advances the plan, the odontogram chart's Existing/Planned/Both selector and legend, the patient's treatment-plans list and the timeline entry, amending an accepted plan (links, the superseded-items warning if you complete an original item first, only the owner can cancel the copy), and — if you want the optional US7 — the odontogram multi-select's *Plan procedure* dialog; Arabic throughout | Patient profile → Treatment plans / Dental chart, Encounter → Add procedure |
| M17 | **Dental chart (010)** — walk through `specs/010-dental-chart/quickstart.md` scenarios 1–9: auto-creation on first visit (adult vs. child dentition), manual init + 409 conflict, tooth status + conditions from the patient profile and from the encounter's *Dental chart* modal (surface validation, encounter linking), a procedure on a tooth with material/shade and *Resolves conditions* (caries turns treated), moving/clearing the tooth number, a deciduous tooth on an adult chart, chart settings (notes, child→adult switch) and the Universal/FDI toggle (persists across reload), RBAC (assistant read-only, receptionist sees nothing), Arabic, and the audit log entries for `dental_chart`/`tooth_record`/`tooth_condition`/`tooth_procedure`; then scenarios 10–12 (surface picker in *Add condition* and the procedure form, *Edit* on a condition) in English too — the agent walked them in Arabic only | Patient profile, Encounter, Admin → Audit log |
| M18 | **Dental chart amendment A (010)** — `specs/010-dental-chart/quickstart.md` steps 13–18 on an **adult-only** chart (the agent used a mixed chart, so its filter count was 12, not 6): Palmer mode and reload, summary counts while you mark missing/implant/caries and treat one, Ctrl-click / Ctrl+Enter multi-select, *Lower* + *Anterior* → exactly teeth 22–27, bulk *Calculus* inside an open visit, then **Admin → Audit log** filtered to `tooth_condition` showing one entry per tooth; sign in as an **assistant** — the selection card has no *Add condition to selected* (the agent cannot sign in as other roles); the new condition types in Arabic | Patient profile, Encounter → *Dental chart*, Admin → Audit log |
| M19 | **Dental chart amendment B (010)** — `specs/010-dental-chart/quickstart.md` steps 19–25 on a clean adult chart: pick services in *Add procedure* and watch *Kind of work* follow them (and the extraction/implant hint), record a filling, crown, root canal, veneer and a three-unit bridge over a missing tooth, then open the chart — check each drawing reads clearly at your normal zoom, the legend, tooltips and *Existing work* summary; record an extraction (tooth turns missing, Audit log `tooth_record` entry), cancel it via the API and confirm the tooth stays missing; an implant; Arabic. Judge whether the grey restoration colour and the bridge bars are clear enough for daily use | Encounter → *Add procedure*, Patient profile → Dental chart, Admin → Audit log |
| M16 | **Visits (009)** — check in an appointment, open it and click *Start visit* (moves to in-progress, opens the clinical page); record a chief complaint/notes and save; add a diagnosis and a procedure (pick a service — name/price pre-fill, edit quantity/discount and watch the total update, save); try completing with nothing recorded (400 inline), then complete it (appointment completes, patient's last visit updates); cancel a fresh visit with a reason; as the owner, reopen a completed visit (a doctor should not see that action); on the patient profile click *New encounter* for a walk-in visit and confirm the timeline shows it and links back; Arabic | Appointments, Patient profile, Visits |
| M15 | **Patient timeline & duplicates (008)** — Patients → *Add Patient*: type a phone + first/last name matching an existing patient, confirm the non-blocking duplicate warning with a link, register a minor without an emergency contact (400 inline errors); open a patient profile: allergy/chronic/medication alert banners, no-show warning after 3 no-shows, financial card placeholder, filter the timeline by type, *Book appointment* opens the booking dialog with the patient preselected; Patients list: filter by gender/status/tags, paginate; Admin → Organization: change the patient number prefix and register a new patient to see it applied; Arabic | Patients, Admin → Organization |
| M14 | **Appointments (007)** — set a provider schedule (Admin → Users → Schedule), open *Appointments*: book via the grid (click an empty cell or *Book appointment*), verify slot chips shrink after booking, try a double booking (409 banner; as owner tick override), confirm → check in → start → complete, cancel with reason, reschedule, no-show ×3 shows the patient warning, week view, group by room, Arabic (RTL grid); Waitlist add/contact/book/remove | Appointments, Waitlist |
| M13 | **Branch settings (006)** — Admin → Branch settings: add a room (duplicate code → error), add Sunday 09:00–13:00 then 12:00–17:00 (inline overlap error), add a holiday twice (409 banner), promote a second branch to main, try deleting the main branch; Arabic | Admin → Branch settings |
| M12 | **Sessions (005)** — `specs/005-auth-refresh-tokens/quickstart.md`: set `JWT_EXPIRES_IN=20s`, wait, navigate → silent refresh; sign out → old refresh token 401 via curl; 5 wrong passwords → locked banner (also with the right password); *Forgot password?* → link in the server log (no SMTP) → reset → login; Arabic | Login, sidebar |
| M11 | **Audit log (004)** — `specs/004-audit-log/quickstart.md`: edit a patient then open *Admin → Audit log* (row + *Details* diff), filter by action *Signed in*, receptionist sees no menu item and gets 403, `psql` UPDATE refused, stop Redis → change still recorded + warning in the server log, Arabic | Admin → Audit log |
| M10 | **RBAC (003)** — follow `specs/003-rbac-permissions/quickstart.md` §3: create a receptionist, edit roles to doctor, sign in as them (no Administration, no *Add patient*); untick *Patients → Create* on Receptionist and confirm a receptionist gets 403; owner matrix read-only; new/delete custom role; last-owner refusal; all of it in Arabic | Admin → Users / Roles |

| M29 | **Clinical depth and patient hub (021)** — the full feature spans US1–US15 (`specs/021-clinical-depth-patient-hub/tasks.md`); most user stories (the hub, chart/perio depth, the appointment↔visit cycle, print/PDF/image export) were built and committed across this branch's earlier sessions. This agent's own pass covered US14 (clinical data exchange — FHIR/CSV/QR export, anonymisation, import preview/apply/discard) and US15 (research analytics — ICC/Bland-Altman/calibration statistics, microbiology panel, 3D perio view) plus the T145-T148 cross-cutting pass, **then a live browser walk on 2026-10-06** (owner: `admin@clinic.com`) that registered a test patient, initialised a dental chart, exported it (JSON, then XLSX — download confirmed), imported a FHIR bundle (preview correctly mapped K02.9/tooth 14 to "caries on tooth 5", apply created the condition and was audited as "apply clinical import"), and confirmed the export/import toolbar buttons, the admin *Clinical data export* nav entry, and the clinic-workspace dashboard (branch board, waiting list, my card) all render correctly. Two real gaps were found and fixed in this walk (see Known limitations). Still pending: the full 15-walk × 4 roles × 2 languages pass, the perio research page's 3D view (needs a real WebGL session), and the microbiology card. | Patient hub, Dental chart, Periodontal tab, `/patients/:id/perio/research`, Admin → Clinical export |

### 022 billing — owner's manual walk

**Agent walk, 2026-10-07/08** (after the review fixes; production build on `vite preview` + a single fresh API process; fixtures: users `w22.*@clinic.test`, patients P-W22-1..4, *Insurer X*):
- **In the browser** (English and Arabic, as admin, doctor A, receptionist, accountant, assistant): steps 1-3 (settings, provider fees, category, services, deactivated service gone from the procedure dialog, automatic draft from *Next steps* with consultation 200 and no VAT for a Saudi patient); step 6 (receptionist from the Today card: *Open invoice* → *Issue* → *Record payment* (610 and *Cash* pre-filled) → *Save* = **SC-001, 4 clicks**; overpayment refused; rest paid from the Done card; chip turns *Paid*); step 7 (hub chip → *Billing* tab, Overview card, booking warning; the assistant sees none of it); step 8 (plan *Invoice plan…* → one phase); receivables page + *Record insurer payment* pre-filled; cash summary; *My income* from `MyCard`; the dev quick sign-in.
- **Through the API** (26 checks, all pass): follow-up fees, coverage split (P2 20 %/80 % with medication 30 %, P3 expired → cash + warning, P4 10 % + VAT), plan item not billed again by the visit, refund limits and the `refunded` field, cancel refused after payments / insurer allocations, credit note CN-2026-00001 for a cancelled procedure of a reopened visit (prompt key returned), insurer payment IP-00001 split over two invoices, part-paid past-due stays overdue, cash summary by method/receiver with refunds apart, provider income own-only for doctors.
- Fixed during the walk: the Arabic booking warning ended in "ر.س.." and the cash-summary table had two "Number" headers; quickstart step 4 now says the visit category is per patient **and** provider (doctor B's first visit is a new consultation, 150).

**Still for the owner**: the print/PDF actions (the receipt after *Save*, invoice, credit note, statement, cash summary) and SC-005 timing — the browser's print dialog blocks automation; the *Create credit note* prompt as seen in the visit page (checked through the API only).

### No-charge visits (bugfix/no-charge-visits, 2026-10-08 — owner decision; MVP v1.17 §12 rule 27)

- **What changed**: completing a visit with nothing billable (fee 0 and no priced procedure left after work billed
  elsewhere) no longer creates an empty draft. The visit stores `no_charge_reason` — `free_follow_up`, `covered_by_plan`
  (set by billing), or `waived` (*Mark no charge*, Invoices Update, with a note); a new consultation at fee 0 is *Not
  invoiced*. Re-completion recomputes (a visit-only draft left with nothing to bill is cancelled as
  `invoice.nothing_to_bill`). *Create invoice* still charges a no-charge visit. New: `POST /encounters/:id/no-charge`,
  `GET /billing/visits-to-invoice` (not invoiced since the billing migration / no charge / drafts older than 2 days),
  Today card `billing_state`, the Invoices page's *Visits to invoice* view, the visit header chip and the *Next steps*
  hint. Migration `20261008090000_no_charge_visits` (enum, four nullable columns, waiver-note CHECK, `(status, end_time)`
  index).
- **Verified by the agent**: `tests/billing/no-charge.test.ts` (the nine acceptance cases, re-completion, waiver, list
  states and scope, Today field, audit counting), the §20 replay and the auth matrix for both routes; client tests for the
  visit page, Today card, *Visits to invoice*, the cancelled-draft reason and the helpers. See the feature log row for
  the totals.
- **Credit due (same branch)**: a credit note may credit a share that was already paid (MVP rule 20), which leaves a
  negative balance — money the clinic owes back. Receivables now list an insurer's credit rows (*Credit due*, outside the
  ageing, with total / credit due / net; allocations still refused on them), and the patient's balance gains `credit_due`
  (hub chip, Overview, *Billing* tab, statement); `outstanding` and `insurer_pending` sum positive balances only.
- **Agent browser walk (Brave, 2026-10-08)**: doctor B completes a free follow-up → no invoice, header chip *No charge —
  free follow-up*, *Next steps* hint, no dead *Open invoice*; a new consultation at fee 0 → Today card *Not invoiced* +
  *Create invoice*, the free one *No charge* without a button; accountant *Visits to invoice* → *Mark no charge* (empty
  reason refused, waiver listed with its note and author); *Create invoice* on a no-charge visit → draft; cancelling it →
  back to *No charge*; Arabic RTL of the new view; refund dialog pre-fills the server's refundable amount; cancelling an
  invoiced procedure of a reopened visit → *Create credit note* prompt → dialog with the procedure pre-chosen →
  CN-2026-00002 (this walk found the credit-due gap above). Also fixed from the walk: the waiver error named the raw
  field (`note`), and count texts lacked plural forms (English "1 visits", Arabic "5 دفعة").
- **For the owner**: drafts that the old behaviour already made empty for free visits stay as drafts (they show under
  *Drafts not issued* after two days; cancel them by hand). Print/PDF actions still need a manual look.

### 023 communication center (MVP v1.18, 2026-10-08)

- **What was built**: bilingual message templates (24 defaults per organisation, placeholders checked per type) and the
  six automations with a send window on *Administration → Communication*; manual messages with a live preview from the
  hub header, the hub *Messages* tab, an appointment (*Send reminder*), an invoice / the *Billing* tab (*Send payment
  reminder*) and the follow-up list; the patient consent record (per channel + marketing, §14 brought forward); the
  *Messages* page (branch log, filters in the address, *Resend*); automatic confirmations, 24 h / 2 h reminders, invoice
  issued, overdue and follow-up messages from a one-minute tick with deduplication; a send worker with retries; staff
  notifications in the bell; the signed WhatsApp delivery-receipt webhook. Drivers: Meta WhatsApp Cloud API, an HTTP SMS
  gateway, SMTP, a log driver for development. Migrations `20261008100000_communication` (+ permission data step
  `message_templates:write` for Owner/Admin) and `20261008110000_message_send_params`.
- **Verified by the agent**: server 187 suites / 3670 tests (every §21 Communication case mapped to a named test in
  `server/tests/communication/README.md`), client 211 files / 2057 tests, lint and build clean. **API walk** against the
  built server with the log drivers (38/38 checks): template refusals, default settings, manual send → *Sent* with the
  sender, unfilled placeholders, consent refusal in both languages, consent audit, booking → notification to the
  provider, cancellation → notification, own booking → none, mark read / read-all, another user's notification → 404,
  doctor refused the branch log, assistant/accountant refused sending, resend of a sent message refused, webhook 404
  while the provider is `log`. **Automatic**: a booking got its Arabic WhatsApp confirmation from the running tick within
  a minute; `scripts/communication-tick.ts --at` at the 24-hour mark made one reminder, a second tick none.
  **Browser walk (Brave, EN + AR)**: the Communication page (RTL), the send dialog from the hub (Arabic general
  template pre-selected, e-mail disabled with its reason, unfilled `{{custom_message}}` highlighted, sent in 3 clicks),
  the *Messages* tab history, WhatsApp switched off on the consent card → the dialog falls back to SMS, the *Messages*
  page in English, the bell as the doctor (unread first, one click opens the appointment's dialog, *Send reminder* there
  pre-fills the Arabic reminder), the Arabic bell. Fixed from the walk: the automation switches always read *On*; Arabic
  notification dates/times used ASCII digits.
- **For the owner**: a real WhatsApp number (Meta test number: token, phone number id, app secret, verify token; point
  the webhook at `<public url>/api/v1/webhooks/whatsapp`) and an SMS gateway account — the agent only ran the log
  drivers; SMTP e-mail with a real mailbox; the 2-hour reminder and invoice-issued messages (off by default) after
  switching them on; the daily failed-message summary (needs a failed automatic message, the morning after).

### 024 segmentation and marketing consent (MVP v1.19, 2026-10-08)

- **What was built**: *Marketing → Segments*: a segment builder (17 filter fields incl. birth month, nationality,
  language, branch, upcoming appointment, open treatment plan; relative dates *more than N days ago* / *within N days*;
  all / any; presets *Recall due*, *Owes money*, *Birthdays this month*, *Agreed to marketing*; known values) with a live
  preview (count, marketing reach per channel, first 20 patients); saved organisation-wide segments (name unique ignoring
  capitals, soft delete, re-counted on open); a 27-column CSV export (BOM, headers in the user's language, formula
  guard, audited, ≤ 50 000 rows). *Send campaign* from a segment: one channel, Arabic and English parts (default marketing
  templates pre-selected, own text possible), now or up to 30 days ahead, a dry run with the audience and samples ending
  with the opt-out line; a one-minute runner (`campaign:tick`) starts it inside the **marketing window** (new setting,
  default 09:00–21:00, on *Administration → Communication*), releases at most `CAMPAIGN_RATE_PER_MINUTE` (60) a minute
  through the 023 send worker, one marketing message per patient per day, consent re-checked at start, release and
  sending; *Marketing → Campaigns* list and page (counts by state and reason, recipients, cancel, polling) and one
  *Campaign finished* notification. Consent: the four choices at registration, the marketing method (*in person / by
  phone / signed form*) and who / when on the hub's *Messages* tab, and WhatsApp *STOP* / *إيقاف* replies (and the *Stop
  promotions* button) switching marketing off. The one-patient send refuses marketing templates; campaign messages are
  never resent. Migration `20261008130000_segmentation` (no permission data step); env `CAMPAIGN_RATE_PER_MINUTE`,
  `SMS_MARKETING_SENDER`. Decisions I1–I35 in `specs/024-segmentation-consent/spec.md`.
- **Verified by the agent**: server 208 suites / 4133 tests (+1 suite skipped: the performance test, 3 tests), client
  224 files / 2253 tests (1 pre-existing skip; the walk fix added one), lint (0 errors; client warnings all pre-existing) and build clean; every
  §21 Segmentation case mapped to a named test in `server/tests/segmentation/README.md`. **Performance (SC-001 / SC-005,
  `PERF=1`, 20 000 patients)**: preview with three conditions 80 ms, no condition 93 ms, the computed-fields worst case
  1 853 ms (limit 2 s); export of 10 000 rows 1 404 ms (limit 10 s). **Browser walk (Brave, EN + AR, log drivers, built
  server + `vite preview`)**: doctor has no *Marketing* section and the URL returns to the dashboard; recall-style segment
  saved in 3 clicks; preview 12 / 3 agreed / WhatsApp 2 / SMS 3 / e-mail 0; export (API) BOM + 27 columns + rows = count,
  Arabic headers; campaign sent in 2 clicks + typing, completed by the runner within a minute (3 matched, 2 sent, 1
  excluded *opted out of this channel*), one bell notification; a second same-day campaign excluded the two patients
  already contacted; the hub shows *Campaign: …* without *Resend* and *Agreed by phone on … — Admin User*; registration
  shows the four choices. Fixed from the walk: the campaign page now also refreshes while *Scheduled* (I35).
- **For the owner**: a real WhatsApp **approved MARKETING template** (Meta) with the *Stop promotions* button, set as
  the marketing template's approved name — free-text marketing on WhatsApp is refused by Meta outside a 24-hour
  conversation; a STOP reply from a real phone through the signed webhook (needs `WHATSAPP_PROVIDER=meta`); a
  **promotional SMS sender** (`SMS_MARKETING_SENDER`, Saudi "-AD" name) with the SMS gateway; the **Ramadan** marketing
  window (change it on *Communication* for the month); opening an export in Excel (Arabic names, the `'` before
  `+966…` phone cells is the formula guard); a campaign scheduled for *Later* across midnight.


### 025 reporting dashboard (MVP v1.20, 2026-10-09)

- **What was built**: the home page's *Today at a glance* (appointments by state with reschedule moves apart, the next
  hour, new patients, today's revenue with the insurers' part, outstanding / overdue, insurers owe, month to date — every
  tile a link) for Reports Read holders, a **finance dashboard** for the accountant and a welcome page with quick links
  for everyone else; *Reports* (sidebar, after Dashboard) with the tabs **Revenue** (billed vs collected by day / week /
  month, credit notes, net billed, VAT, collection ratio, comparison with the previous period; by doctor with plan
  invoices attributed to the plan's doctor and *Not linked* / *Insurance companies* rows; by service / category with the
  reconciling rows; by payment method), **Patients** (seen, new vs returning, registrations and conversion, where
  patients come from), **Appointments** (statuses, completion / no-show / cancellation rates over settled appointments,
  *Not closed*, by doctor, reminders with vs without, the no-show list with *Rebook*, repeated no-shows) and
  **Outstanding** (largest first, age buckets, credits due, insurers owe, minimum amount, *Send payment reminder*);
  period presets and custom dates, grouping, branch and doctor filters in the address; scopes — the doctor sees their own
  practice (Revenue / Patients / Appointments, own row only), the accountant money only (Revenue / Outstanding); *Download
  CSV* on every table (≤ 10 000 rows, formula guard, audited `export`) and *Print* (bilingual PDF, audited `print`); caches
  10 min (reports) and 5 min (dashboard, invalidated by appointment / visit / invoice / payment / credit-note /
  insurer-payment / patient writes) with *Refresh*. Kit `BarChart`. Migration `20261008140000_reporting_indexes` (five
  indexes). *My income* now counts plan invoices too (attribution). Visits are dated by the organisation's local day
  (I37 — they were UTC-dated, so a visit between 00:00 and 03:00 Riyadh time fell on the previous day). Decisions I1–I38
  in `specs/025-reporting-dashboard/spec.md` — **I10 for the owner to confirm**: a credit note counts as
  `patient_amount + insurer_amount` (those already include their tax; the amendment's formula would add the tax twice).
- **Verified by the agent**: server 225 suites / 4 476 tests (+ the skipped 024 performance suite, 3 tests) — run in
  foreground chunks between 00:00 and 03:00 Riyadh time, the window I37 fixes; client 244 files / 2 526 tests (1
  pre-existing skip); lint (0 errors; client warnings all pre-existing) and build clean; every §21 Reporting case mapped
  to a named test in `server/tests/reports/README.md`. **Volume (SC-006, `--volume year`, 25 000 appointments / 20 000
  invoices)**: year reports computed / cached — revenue 287 / 11 ms, by doctor 209 / 4, by service 242 / 10,
  appointments 325 / 7, patients 347 / 6 (was 43.8 s before the `seenRows` fix, I36), outstanding 54 / 6; the dashboard
  of a 150-appointment day 105 / 4 ms. **Browser walk (Brave, EN + AR, demo month)**: Owner home page = the dashboard
  API figures; *Today's revenue* → Revenue · Today in 1 click; *This month*, the chart and day table; Patients (38 = 6
  new + 32 returning); Arabic Outstanding (Arabic-Indic digits, buckets); the accountant's finance dashboard; the doctor's
  tabs and the refused *Outstanding* link; API scope refusals (accountant, receptionist, doctor, another doctor's
  `provider_id`) and the 400-day range refusal. Fixed from the walk: a 43 px horizontal page scroll in Arabic (sr-only
  header labels) and dates breaking at a hyphen (I38).
- **For the owner**: confirm I10 (credit notes and tax); *Print* and *Download CSV* in the browser (open the CSV in Excel —
  amounts as numbers, Arabic headers in Arabic); the live update with two browsers (check-in + a 100 cash payment → the
  owner's card within a minute); the no-show *Rebook* flow (3 clicks); quickstart steps 10–15. The dev database now holds
  the demo month (`npm run seed:report-demo`: users `sara.demo`, `omar.demo`, `accounts.demo`, `reception.demo`,
  `assistant.demo` @clinic.com) and a separate throw-away organisation *Report Volume (025)* from the volume run (~100 000
  rows, unrelated to the main clinic — delete it when no longer needed).

### 026 pilot readiness (MVP v1.21, 2026-10-09/11)

- **What was built**: everything needed to run one real dental clinic's pilot week safely. **US1 sessions**: the
  refresh token moved out of browser storage into an `HttpOnly`/`Secure`/`SameSite=Strict` cookie scoped to
  `/api/v1/auth`, the access token lives in memory only; rotation with a 20 s grace window and reuse detection
  (`session_reused` revokes every session); `requireSameSiteRequest` (origin + `X-Requested-With: clinic-web`) on
  refresh/logout; immediate revocation on deactivate/delete/password-set/reset/change-password; *Change password* in
  the user menu; `bootstrap.ts` (no default credentials, ~200-entry weak-password list, `OWNER_PASSWORD_FILE`).
  **US2 front door**: `CORS_ORIGINS` allowlist, helmet security headers + CSP, per-bucket IP rate limits (sign-in
  counts failures only, forgot/reset/refresh/import-preview/client-errors/a general `api` ceiling), body-size limits
  (413 `payload_too_large`), `docs/audits/2026-10-security-review.md`. **US3 observability**: `/health/ready`
  (database/Redis/storage, 503 naming only what failed), structured JSON logs with a request id and redaction,
  optional Sentry with scrubbing, client error reports (`/client-errors`, 20/min), `ErrorBoundary` shows a
  `reference`; server/client Dockerfiles, `deploy/` (Caddyfile + CSP, compose, maintenance page, `deploy.sh`/
  `rollback.sh`). **US4 storage/backups**: `S3FileStorage` alongside local (`STORAGE_DRIVER=s3`), `storage-copy`
  CLI, `deploy/backup/` (hourly `pg_dump` → `age`-encrypted → `rclone` off-site, heartbeat, retention), `restore.sh`
  + `verify-restore` — a real drill against the dev database round-tripped in 5 s end to end (T047). **US5 patient
  import**: `/patients/import` (Excel/CSV, bilingual headings, preview with ready/incomplete/duplicate/refused
  groups, apply with resumable progress, undo, `previous_file_number`, the *Incomplete* badge + *Complete details*
  across the hub/list/picker/appointment dialog, report figures that exclude imports). **US6 CI/E2E**:
  `.github/workflows/ci.yml` (lint, typecheck, both test suites against real Postgres/Redis, both builds, migration
  safety + schema-drift, `npm audit`, image build), `check-migration-safety.mjs`, `check-bundle-size.mjs`,
  `e2e/critical-path.spec.ts` (the MVP §22 23-step journey against the real built images) + `e2e/arabic.spec.ts`.
  **US7 performance**: `perf-data.ts`/`perf-timing.ts`, a pilot-plus dataset (20 000 patients, 60 000 appointments,
  41 851 completed visits, 45 000 invoices, 50 000 payments, 1 080 002 audit entries) — every budgeted read within
  its D14 budget with margin (T069's table), client bundle 243.8 KB of a 267 KB budget. **US8 connection states**:
  offline / service-restarting (retried 1-2-4-8-15 s, clears on the first success, form values kept) / 429 /
  unexpected-with-reference banners, bilingual. **US9 help/demo**: the in-app Help guide (28 topics, role-filtered,
  reachable in 1 click from the header to the guide and 2 to the current screen's own topic), `demo-clinic.ts`
  (`--size small|full`, `--reset`, a fictional bilingual clinic built through the real services). **US10 runbooks**:
  `docs/operations/{deployment,go-live-checklist,first-day-setup,support,incident-response,backup-restore,
  release-rollback,pilot-exit}.md`.
- **Verified by the agent**: full server suite (`npx jest --maxWorkers=1 --workerIdleMemoryLimit=1200MB
  --forceExit`) 265 suites (2 opt-in perf/S3 suites skipped) / 4797 tests — green except the pre-existing flaky
  `tests/reports/dashboard.test.ts` ("the cache store down" 503 vs 200) and `tests/communication/notifications.test.ts`
  ("caches the unread count", Redis TTL `-2`), both confirmed to fail even run completely alone (an interaction
  with this machine's Redis/timing, not a 026 regression — out of scope per the owner's instructions); full client
  suite (4 foreground shards, `npx vitest run --shard=n/4 --maxWorkers=2`) 262 files / 2634 tests, all green (1
  pre-existing skip); `lint` + `typecheck` + `build` green in both workspaces. **CI** (GitHub Actions, commit
  `db05f63`): `lint-types`, `build`, `migrations`, `audit` and all 4 `client-test` shards green; `e2e` green
  (English + Arabic, against the real built images); `server-test` shard 1 failed only on the two known-flaky files
  above plus `tests/encounters/workflow.test.ts` (also pre-existing per the owner); GitHub Actions' default
  fail-fast cancelled the other two server-test shards once shard 1 failed, so they did not get an independent
  green confirmation on that exact run — everything that *did* run on every shard passed. **Two real bugs found
  and fixed in this polish pass** (not pre-existing flakiness): (1) `e2e/critical-path.spec.ts` step 6 ticked
  `communicationTick(new Date())` — the real wall clock — but confirmations only fire while the organisation's
  local time is inside its send window (default 08:00-21:00 Asia/Riyadh); CI running outside that window (observed:
  18:28 UTC = 21:28 Riyadh) made the step fail for a reason that had nothing to do with worker speed or
  concurrency — fixed by ticking at the appointment's own day just after the window opens (always after the real
  booking, always inside the window, deterministic regardless of when CI runs); the same step's branch *Edit*
  button locator also picked up a second match on a CI retry (a room created by the failed first attempt renders
  its own *Edit* button) — `.first()` fixed it. (2) `server/tests/cycle/today.test.ts` asserted the Today board's
  full patient shape without the `details_incomplete` field US5 added to it — a genuine, deterministic gap (the
  fixture patient is written straight to the database without `date_of_birth`/`gender`, so it is really
  incomplete), caught by a clean local full-suite run and confirmed fixed by running the file alone (8/8). **T080
  quickstart walk** (`vite preview`'s dev-server equivalent — `npm run dev` client + server against the local
  Postgres/Redis, Brave via the Claude-in-Chrome extension, English then Arabic; the MVP §22 critical path itself
  is covered by the e2e suite above against the real built images, so this walk focused on 026's own new screens):
  confirmed no `token`/`refresh_token`/`user` in `localStorage` or `sessionStorage` after sign-in (only
  `i18nextLng`) and an empty `document.cookie` (consistent with the refresh cookie being `HttpOnly`); the Help
  button opens the guide in 1 click with *This screen*'s own topic first, a topic page in 2 clicks total, fully
  mirrored in Arabic (RTL, `Your tasks`/`هذه الشاشة` badge correctly on the topic matching `from=`); Patients →
  *Import* in 1 click, the import page's branch select / *Excel template* / *CSV template* / `FilePicker` /
  *Import history* empty state, fully translated and mirrored in Arabic; stopping the API mid-session showed the
  Arabic *Service restarting* banner with skeleton content, and restarting it cleared the banner and loaded the
  real dashboard figures automatically within the retry schedule, with no page reload. Not independently re-walked
  in this pass (already covered by other recorded evidence): the full §5 backup/restore drill (T047, real numbers
  above), the §6 deploy/rollback smoke test (T042, real bugs found and fixed there), the §7 CI failure-injection
  matrix (exercised while building each CI job in Phase 8), and the §8 patient-import full apply/undo cycle (already
  covered by `tests/patient-imports/*`'s 64 green tests and `PatientImport.test.tsx`) — a full from-scratch manual
  repeat of each was judged lower value than the fixes above for the time available.
- **For the owner**: quickstart.md steps 13–16 — decide hosting (D3) with counsel, walk §22 as each role on staging
  in both languages (and review the Arabic Help text — agent-drafted), run the restore drill on staging with the
  real private-key holder, then the pilot week itself (five working days, sign `docs/operations/pilot-exit.md`).
  MinIO's `minio/minio` image is no longer pullable anonymously from Docker Hub/quay.io (an upstream licensing
  change, unrelated to this feature) — `deploy/compose.yaml`'s `local-s3` profile now uses `bitnamilegacy/minio`
  instead, confirmed as a drop-in; a production deployment normally points `S3_ENDPOINT` at a managed/self-hosted
  S3-compatible service rather than this bundled MinIO anyway. Local Docker Desktop was intermittently unstable on
  this machine during the session (container-name conflicts, unrelated to the feature) — if a deploy/build step
  misbehaves on a clean machine it almost certainly will not reproduce.

## 5. Known limitations / follow-ups

- **026 pilot readiness** — design notes and open items: MFA, a per-user session list, and platform-admin
  identity are explicitly out of scope (027); the restore drill target is RPO ≤ 15 min / RTO ≤ 4 h with a managed
  database's point-in-time recovery — this session's local drill (5 s round trip on a small dev database) proves the
  mechanism, not the RPO/RTO numbers themselves, which depend on the hosting provider the owner has not chosen yet
  (D3); the Help guide's Arabic text is agent-drafted and, like the clinical catalogue's Arabic names (017), wants a
  native speaker's read before the pilot; the demo-clinic CLI's `--reset` can never delete the demo organisation
  itself once anything has happened in it (the audit-log trigger is immutable even for this command — spec §17) —
  it wipes and rebuilds the organisation's *content* instead, under the same org/branch/staff; a handful of
  concurrency-timing server tests (`tests/billing/{payments,insurer,refunds-credits}.test.ts`,
  `tests/cycle/today.test.ts`'s own flaky cases distinct from the fixed one, `tests/reports/dashboard.test.ts`,
  `tests/communication/notifications.test.ts`, `tests/encounters/workflow.test.ts`) fail occasionally under heavy
  CI concurrency or on this particular machine's Redis — confirmed pre-existing (unmodified by this branch vs
  `master`) and out of scope for this feature; `deploy/compose.yaml`'s bundled MinIO now runs `bitnamilegacy/minio`
  (the upstream `minio/minio` image lost anonymous pulls mid-session, unrelated to 026) — a production deployment
  should point `S3_ENDPOINT` at a real managed or self-hosted S3-compatible service regardless.
- **bugfix/tenant-isolation (2026-10-08, hotfix — findings 1, 4 and 6 of the 2026-10-08 product overview, Appendix B; that overview was retired on 2026-10-23)**:
  - **Client-supplied branch ids are scoped to the caller's organisation.** `GET /patients`, `GET /patients/search` and
    `POST /patients/search` took `branch_id` from the query/body unchecked — a user who knew another tenant's branch id
    could list and search its patients. The same gap was in `GET /appointments` (whose per-branch day cache could serve
    the other tenant's list), `GET /appointments/calendar` (the other branch's hours, holidays and rooms), `GET /waitlist`
    (it expired the other branch's entries before its organisation-scoped read), `GET /providers` (no data leaked — the
    query is organisation-filtered — now 404 like the schedule routes), and in two writes: `POST /users` / `PUT /users/:id`
    could put a user in another organisation's branch (whose default lists would then be that branch's) and
    `POST /waitlist` could file an entry under it. One rule now, in `branch.service`: `branchInScope` (a filter → 404
    `errors.branch_not_found`, as `getBranch`, the Today board and the cash summary already did; billing now uses it) and
    `assertBranchField` (a stored field → 400 on `branch_id`, as patient registration already did). The other
    branch-taking routes (slots, next available, Today, cash summary, provider schedules, `/branches/:id/*`, holiday copy,
    booking, registration) were already checked; `server/tests/tenancy/branch-scope.test.ts` replays all of them with two
    organisations (404 for the foreign branch, 2xx for a second branch of the caller's own).
  - **Numbers are unique per organisation.** `patients.patient_number`, `encounters.encounter_number` and
    `treatment_plans.plan_number` were UNIQUE database-wide while their counters are per organisation, so a second
    organisation's first patient (P-00001) failed to register. Migration `20261008120000_tenant_numbering` adds
    `organization_id` to `patients`, `appointments`, `encounters`, `treatment_plans` (backfilled from the branch, kept by the
    database trigger `set_organization_from_branch` so no writer supplies it, FK to `organizations`) and replaces the four
    global UNIQUEs with `(organization_id, number)`. Appointment numbers move from the database-wide
    `appointment_number_seq` to the per-organisation `appointments` counter (seeded per organisation from its highest
    existing number); the old sequence is left in place unused (drop it in a later migration). Invoice, payment, credit-note
    and insurer-payment numbers were already per organisation (022). Tests: `server/tests/tenancy/numbering.test.ts`.
  - **The Cairo font is in git.** The `.gitignore` rule `Fonts/` (meant for the root folder of source weights) also
    matched `client/public/fonts/` on Windows; it is now `/Fonts/` and the four served TTFs + `OFL.txt` are tracked. Note:
    `OFL.txt` is a short notice pointing at openfontlicense.org, not the full OFL 1.1 text the licence asks to ship with
    the fonts — add the full text before distributing builds.
  - **Left for the SaaS platform feature** (Appendix B 2, 3, 5, 7): an Owner can still change their organisation's
    `status` and `subscription_plan` through `PUT /organizations/:id` (nothing reads them for access yet); `POST
    /organizations` still creates an organisation without a branch or user; channel identities are global environment
    variables; the production-hardening baseline (CORS allow-list, security headers, deep `/health`, IP rate limiting).
- **025 reporting dashboard** — design notes: every period and day uses the organisation's time zone; balances (outstanding, overdue, insurers owe) are as they stand now whatever period is asked; reminder figures start the day the communication migration was applied (*—* before); the dashboard is cached 5 min and invalidated on writes, reports 10 min (*Refresh* recomputes); CSV lists stop at 10 000 rows (422) and printed lists show the first 100 rows; a credit note counts without adding its tax again (I10, owner to confirm); `PatientDocumentsSection` (012) has an sr-only *Actions* header like the one fixed in 025 (I38) and can add a page-wide horizontal scroll when its table is wider than the screen.
- **024 segmentation and marketing consent** — design notes: the marketing window, the daily limit (`mkt:<patient>:<local date>`) and every date condition use the organisation's time zone; `last_visit_date` is compared as its stored day (I10); the dry run's eligible count never subtracts *already contacted today* (that is decided at release, I18); the runner holds a Redis lock per organisation but correctness rests on the conditional status moves and the unique keys; campaign runner actions, campaign messages and patient STOP replies are not audit entries (the campaign, recipients, messages and consent row are the trail); phone cells in the export start with `'` (formula guard on `+`); withdrawing marketing by phone after an in-person agreement takes two changes (method, then the switch — I29); the campaign page polls every 15 s while scheduled or sending.
- **023 communication center** — design notes: the send window and every day count use the organisation's time zone (branches carry none); confirmations look at appointments booked in the last 2 days whatever their date; an overdue reminder covers all the invoices reaching the mark that day (linked to the invoice when there is one); a resend is a new manual message to the patient's current number; automatic messages and webhook reports are not in the audit log (the message row is the trail); read notifications are deleted after 90 days; notification times are written 12-hour (the user's 24-hour preference is not applied to that text); the `messages-changed` / notification poll is 30 s. The consent record is done, campaigns and bulk sends are 024.
- **021 clinical depth and patient hub** — ⚠ several items need owner follow-up before this feature is fully closed:
  - ~~`QrExportModal`/`buildXlsx`/`ExportMenu` exist and are unit-tested but aren't mounted on any real page~~ — **fixed 2026-10-06**: `ExportMenu` is now in the hub's Chart tab and the perio exam page; a QR-code button and `ImportMenu` (one-click file picker → preview → apply/discard) were added to the perio exam page and chart tab respectively; XLSX is wired as a client-built export format in both `ExportMenu` and the admin cohort page. Verified live: `qrcode-generator` and `write-excel-file` now load as real lazy chunks, and a full export and a full FHIR import round-trip both work end to end.
  - No performance seed exists (`server/scripts/seed-perf-patient.ts` and a 10,000-patient seed are referenced by tasks.md T147 but were never built) — SC-002, SC-008, SC-012, SC-016 and SC-017 are **not verified** at the spec's required data volume; only informal sanity checks against the small dev DB were done (hub/overview ~0.24s, perio-analytics ~0.08-0.09s on a handful of rows).
  - The official HL7 FHIR R4 validator was not run against a sample export (judged too heavy a toolchain install for the sandbox). A manual structural review instead found and fixed a real compliance bug: `Condition.bodySite` was emitted as a single `CodeableConcept` where FHIR R4 requires an array (fixed in `server/src/modules/clinical-exchange/fhir.ts`, with the import-side tooth lookup now accepting either shape). `Condition.clinicalStatus` is still emitted as `{text: ...}` without the R4 ValueSet `coding` a stricter validator would want — not fixed, low risk, flagged for a future pass.
  - Tasks.md T149 (the 15-walk quickstart across 4 roles × 2 languages) was not performed by the agent — only a non-browser smoke check (dev server boots, `/health` ok, the new US14/US15 routes 401 rather than 404/500 when unauthenticated). This is the owner's manual check — see M29 above.

- **020 front-desk intake** — owner walk pending (M28); the agent used no browser, so the screens were seen only through component tests: the layout of the intake dialog, the nested dialog (the intake dialog is a `<dialog>` opened from inside the appointment dialog), the Arabic mirror and the SC-001 / SC-003 timings are unverified. Design notes: the branch's day is the organisation's time zone (branches carry none); a save that changes no value writes nothing and names no updater, and a save from a visit that only stamps the visit on the appointment's intake is audited as an update of `encounter_id` without naming an updater; the intake scope on the appointment follows the caller's `appointments:read` scope and in the visit their `encounters:read` scope (the Assistant is widened to the branch's in-progress visits, as for findings); the follow-up list is organisation-wide (not limited to the caller's branch), is built and paginated in memory from registered sources, and `older=true` returns the old rows together with the recent ones; a follow-up counts as booked by any scheduled or confirmed appointment of the same patient and provider from today on, whatever its type; three locale keys were added to the contract's list (`intake.glucose_timing.label`, `intake.load_failed`, `follow_ups.retry`). `CLAUDE.md`'s *Known drift* line still names "020" for the Service-status item, which is the billing feature (now 022).
- **020 API walk (controller, 2026-10-01, after the merge into `master`)**: quickstart steps 1–9 run against the dev
  server through the API with fresh users of each role (all named *Walk020*, patient P-00006 in the dev database):
  **40 of 40 checks passed**.
  - The receptionist records all nine values on today's checked-in appointment (201, BMI 25.2, under 1 s).
  - Pulse 900, diastolic above systolic and an empty intake are each refused on the field, and nothing is saved.
  - The receptionist gets 403 on visits and on a visit's intake.
  - The doctor's visit shows the same record with no re-typing, and corrections from the visit and from the
    appointment are seen on both sides.
  - The audit trail holds one create and two updates with old and new values, and no empty appointment update.
  - The walk-in visit takes its own intake; the assistant can edit it; another doctor gets 404.
  - Completing the visit is not blocked by the intake, and the intake is then read-only on both sides.
  - The follow-up row has the right fields and no clinical content; booking turns it to *Booked*, and *Not booked*
    hides it.
  - The doctor sees only their own rows; the assistant and the accountant get 403.

  The screens were then walked in a real browser (next entry).
- **020 UI walk (agent, 2026-10-01, real browser)**: quickstart steps 1–10 in English (headless Chrome) and
  steps 1–4 and 8 in Arabic (a visible Brave window), signed in as each role (users *Walk020UI*, patient P-00007).
  **Every step passed**, with no console error and no failed request on any of 27 page sessions. 66 screenshots
  were kept outside the repository.
  - **Step 1**: the intake dialog opens on top of the appointment dialog, focus starts on systolic and Tab follows
    the form; the live body-mass index and the saved section (values, units, mark, note, *Recorded by*) are right.
  - **Step 2**: out-of-range and diastolic messages name the field and range; nothing is sent.
  - **Step 3**: `/encounters` and a visit URL send the receptionist to the dashboard.
  - **Steps 4–7**: the *Intake* card in *Complaint*, the *Summary* row with *Go to step*, corrections from both
    sides, the walk-in visit and the assistant's edit, and read-only after completion, all as specified.
  - **Steps 8–9**: *Book follow-up* opens the booking prefilled (patient, provider, date, type *Follow-up*); the row
    turns *Booked* and the *Not booked* chip hides it. Scopes as specified.
  - **Step 10**: *Patient file* opens in a new tab and the typed values stay; the new allergy shows on the next
    visit.
  - **Arabic**: `dir="rtl"`, the blood-pressure pair stays left-to-right, Arabic-Indic digits and `٫` are accepted,
    labels, units and error messages are Arabic; table dates are Gregorian with Arabic-Indic digits.
  - **SC-001**: 3.8 s (English) and 5.6 s (Arabic) from opening the appointment to the saved values — automated,
    so only a lower bound for a person. **SC-003**: 3 clicks in both languages.
  - **Today's slots**: none were left after 16:30, so today's appointments were booked through the API and checked
    in through the screens; the visits were completed through the API.
  - **Defect found and fixed** (branch `bugfix/nested-modal-escape`): Escape in the intake dialog also closed the
    appointment dialog behind it and lost the typed values, because React passes a nested dialog's `cancel` event to
    the outer `Modal`. `Modal` now closes only when the event came from its own dialog; a kit test covers it.
  - **Open, minor**:
    - Focus goes to the page, not the opener, when the intake dialog closes (already fixed on the 021 branch).
    - *Save* sits below the fold of the intake dialog at 1366×900.
    - In Arabic, *Recorded by* shows a Latin-digit time next to an Arabic-Indic date.
    - The Arabic booking dialog shows the patient's English name.
    - A follow-up counts as booked by any later scheduled appointment with the same doctor, even one made before
      the visit (as research R7 specifies).

  Still the owner's (M28): a person's own pass, mainly the SC-001 timing by hand.
- **019 walk (agent, 2026-09-30, Arabic UI, real browser)**: start (18/38 skipped, 46 implant), keyboard entry in probing order (distal to mesial, `+2` = 12, `b`/`s` marks, `g` then `2` and `-1`), per-tooth autosave (values verified on the server), live graph and summary (hand-checked: 7 sites, mean 6.0, 6 sites >= 4, 4 sites >= 6, BOP 14.3%), complete, timeline entry, Owner reopen -> edit -> complete with audit rows, compare (3 mm change flagged worse, 1 mm not). Two bugs found and fixed in the walk: graph/summary did not update until reload; an owner/admin (not a provider) could not start an exam (now asked to pick the examiner). Timing: tooth save 53 ms, exam GET 21 ms. Not walked: English UI, assistant login, visit entry point (tests only), physical Arabic keyboard.
- **019 periodontal charting** — owner walk pending (M27); the agent had no browser: the grid's layout at real widths, the graph proportions (the millimetre scale uses `TYPICAL_LENGTH_MM`, textbook averages per side-art template; third molars reuse the second-molar art), key handling on a physical Arabic keyboard, the offline *Retry* path and SC-002/SC-005 timings (T025) were not seen. Design notes: teeth marked missing/implant in the dental chart are copied into the exam once when it is created (later chart changes do not re-sync a draft); the graph draws furcation glyphs on the buccal row (b, m, d) and the lingual row (l) only; a perio exam linked to a visit changes no visit step tick or summary figure (owner decision); the grid keeps typed values on a failed save and retries when the cursor next leaves a tooth, on blur or with *Retry*; the async save state makes the grid tests print React `act(...)` warnings (harmless). Plaque/gingival indices, staging/grading and a printable chart are out of scope.
- **018 guided visit** — owner walk pending (`specs/018-guided-visit/quickstart.md` steps 1–10, EN then AR, including the step recount against the audit's S009 — SC-001/SC-003 are not measured by the agent; the sticky offset, the scroll spy and the Advanced chart's width inside the main column were not seen in a browser). *Mark chart reviewed* is page-session state by design (reset on reload). The *Plan procedure* button is the chart's existing label (the spec's "Plan this tooth"). The booking warning needs `appointments:read`; without it no warning is shown. `PlanSummary.encounter_id` is optional on the client type (plan detail fixtures) though the list endpoints always send it.

- **017 catalogue scope**: the seed holds the 202 billable ICD-10-CM FY2026 codes of K00–K14 (the spec estimated ~300) plus 87 local entries; other chapters (e.g. diabetes, hypertension) appear only as the listed chronic conditions. Seeding is insert-only, so a later code list adds new codes but never edits or retires existing rows. `K02.1` (used in early spec examples) is a WHO ICD-10 code, not ICD-10-CM — the examples now use `K02.52`.
- **017 *Add to chart*** is orchestrated by the client over the existing audited bulk endpoints (chart creation, then the bulk call) — the two steps are not one transaction; the chart-mapping of a finding follows the catalogue entry's *current* mapping (names and codes are snapshots, the mapping is not). Pressing it again skips teeth that already have the condition active ("Already on the chart" toast), so a reload no longer stacks duplicates.
- **Patient registration follow-up (MVP v1.13, 2026-09-30)**: `patients.middle_name` / `middle_name_ar` (migration `patient_middle_name`), date of birth required on create, male/female only in the forms (the `other` value stays valid in the API), full age on the profile, and the medical lists as pick-or-type chips (kit `ChipListInput`, suggestions in `components/patients/medical-options.ts`, stored as "English / العربية"). The suggestion lists are agent-drafted and need the same clinical review as the catalogue (M26). Names elsewhere (visit, appointment, plans) still show first and family name only.
- **017 Arabic names** are agent-drafted and unreviewed by a clinician (M26); the yearly ICD update process is not automated.
- Cairo ships as TTF; converting to WOFF2 (needs `fonttools`) would cut ~60 % of the font payload.
- Redis runs the audit queue, refresh-token sessions, lockout counters and reset tokens, and (since 008) patient profile/search caching. The API refuses to start without Redis.
- Patient financial summary (`/patients/:id/balance`) ships as a `{ total_billed: 0, total_paid: 0, outstanding: 0 }` placeholder until billing (016).
- Without `SMTP_HOST`, password-reset emails are written to the server log (`warn`) instead of being sent.
- Grants are resolved from the database on every request (one indexed query); Redis caching of grants is deferred to Phase 6.
- Appointment edge case 5 (bulk reschedule when a provider is sick) remains deferred as a later UI convenience; edge case 6 (walk-in visit without an appointment) shipped with 009.
- Providers without a schedule are treated as available during branch hours (documented assumption); the `services` catalogue read via `GET /services` is minimal (name/duration/price/status) until billing (016) adds categories and write routes.
- Per-tooth invoicing (016) is not in this feature.
- **012**: no in-browser DICOM/TIFF viewer — those two types download only (JPEG/PNG/PDF preview via an `<img>`/`<iframe>` object URL). No orphan-file sweep: a crash between writing the file and inserting its row (R5) can leave an unreferenced file under `UPLOAD_DIR`; it is never listed or served (every read goes through a row) but nothing currently reclaims the disk space. Only the `local` storage driver is implemented; `STORAGE_DRIVER` is validated at boot but an S3-compatible driver is future work *(superseded by 026: `S3FileStorage`, `STORAGE_DRIVER=s3`)* behind the same `FileStorage` port. Uploads are one file per HTTP request (the client queues multiple files, two at a time) — no server-side multi-file batch endpoint.
- ~~**011 research R9**: patient, encounter and treatment-plan numbers (`P-`, `ENC-`, `TP-`) all use `nextSequence`, a per-organisation counter, not a globally unique column — the numbers would collide once a second organisation exists in the same database.~~ — **fixed 2026-10-08** (bugfix/tenant-isolation): the uniqueness is per organisation now, appointment numbers included.
- **011**: an amendment's price lock is independent of its original — a draft amendment always accepts new prices even though the original it copies from may be accepted/in_progress with prices locked; this is intentional (research R10) since the amendment restarts the draft→presented→accepted cycle.
- 010 tightened the 009 tooth-number range: deciduous is now the four FDI quadrants 51–55/61–65/71–75/81–85 (52 valid numbers) rather than the contiguous 51–85 block 009 originally accepted; `shared/teeth.ts` is now the single source of truth for numbering/anatomy, shared by the server and mirrored in `components/dental/teeth.ts` on the client.
- Deciduous teeth are stored by their FDI number (an integer) because their Universal labels are letters (A–T) that cannot be stored in the `tooth_number` integer column; the client/server both map the stored FDI number back to the Universal letter for display.
- The §20 qualifiers (own / summary / financial) are stored and exposed to controllers as `req.permission.scope`; the modules that own appointments, encounters, invoices, messages and reports (007+) apply them.
- Existing users created before 003 (other than the seeded admin) hold no role until an owner assigns one; `npm run seed` gives `admin@clinic.com` the owner role.
- Server test teardown (fixed in 010 amendment A): `disconnectDb()` now also disconnects the app's own Prisma client, which Jest re-creates per test file — the full run had grown past Postgres `max_connections` (peak 103 → now 16), giving random 500s; `auth-matrix` now tears down Redis/the audit queue so `npm test` exits instead of hanging. Do not run two server suites at once against the same Postgres.
- 010 amendment B notes: tooth procedures recorded before the amendment took the kind of their *service*; custom procedures without a service (e.g. a hand-typed "Composite filling") stay *other* — edit them and pick the kind. Services outside the default catalogue have no kind until service editing arrives with 016. Rule 8 is never applied retroactively. On Windows, `prisma migrate dev` / `prisma generate` fails with `EPERM` while an API dev server holds the query engine — stop it first.
- **015**: (1) the role-copy `create` audit entry has `changes: null`, so it does not list the copied permissions (the audit middleware records no create snapshot); (2) an out-of-hours reschedule returns 400, not 422; (3) *Next available* falls back to branch hours on days with no provider schedule row; (4) client lint shows 29 warnings vs the 27 baseline (2 new unidentified set-state-in-effect-type warnings).
- **014**: only three preferences exist (last booking source, chart notation, chart work view); the interface language stays per browser because it is chosen before signing in. A change made on another computer shows after the next sign-in or page load (no live push). The session-return email lives in `sessionStorage` (forgotten when the tab closes); the page to return to travels as router state. The header search is the existing quick search (active patients of the user's branch, at most 10). Viewer *Previous* / *Next* moves within the list page it was opened from (20 documents). *Save and add another* advances only the last run of digits in a room's name and code (`Chair 9` → `Chair 10`, no digits → empty). A new plan's first phase is a second request: if it fails, the plan opens without a phase and a warning says so. *Copy to other open days* replaces the target days' ranges in the form; the branch hours come from the signed-in user's branch. Appointment day-list caches pick up the new patient alert fields on their next refresh (TTL-bounded).
- **013**: `phone_normalized` is computed with the branch's `country` when a patient is written; changing a branch's country later does not re-normalise its existing patients (no screen edits `country` today — research R11; re-run the migration's `UPDATE … canonical_phone(…)` if it ever changes). Numbers from countries outside the supported map (SA, AE, KW, QA, BH, OM, EG, JO) keep their typed digits. Pre-existing test bugs fixed on the way: `tests/appointments/calendar-waitlist-providers.test.ts` built "Tuesday" as `nextDate(2)` and failed whenever the suite ran on a Sunday (now derived from the Sunday date); `transitions.test.ts` reused a booked slot. Observed in the walk (pre-existing, not in the audit — for 014): the date-of-birth rule is only "not in the future", so a mistyped year such as 0006 is accepted; a lower bound (e.g. 1900) belongs with the form shortcuts. Client lint: 27 warnings (master had 29), all advisories in the codebase's load-in-effect pattern.

## 6. Feature log

| Date | Feature | Merged to master | Tests added |
|---|---|---|---|
| 2026-09-21 | 001 foundation-hardening | yes | server 15 suites / client 12 files |
| 2026-09-21 | 002 design-system-adoption | yes | client +12 files (24 total) |
| 2026-09-21 | 003 rbac-permissions | yes | server +5 suites (20 / 232 tests), client +2 files (26 / 110 tests) |
| 2026-09-21 | 004 audit-log | yes | server +3 suites (23 / 264 tests), client +1 file (27 / 116 tests) |
| 2026-09-22 | 005 auth-refresh-tokens | yes | server +3 suites (26 / 275 tests), client +2 files (29 / 126 tests) |
| 2026-09-22 | 006 branch-rooms-hours-holidays | yes | server +1 suite (27 / 319 tests), client +1 file (30 / 133 tests) |
| 2026-09-22 | 007 appointments | yes | server +3 suites (30 / 386 tests), client +2 files (32 / 148 tests) |
| 2026-09-22 | 008 patient-timeline-duplicates | yes | server +1 suite (31 / 396 tests), client +0 files, +4 tests (32 / 152 tests) |
| 2026-09-22 | 009 encounters | yes | server +5 suites (36 / 509 tests), client +2 files (34 / 165 tests) |
| 2026-09-23 | 010 dental-chart | yes | server +6 suites (42 / 611 tests), client +1 file (35 / 174 tests) |
| 2026-09-23 | 010 amendment: surface picker & condition edit | yes | client +2 files (37 / 193 tests); server unchanged |
| 2026-09-23 | 010 amendment A: chart quick wins (Palmer, summary, multi-select + bulk conditions, v1.2 condition types) | yes | server +1 suite (43 / 628 tests), client +3 files (40 / 215 tests) |
| 2026-09-23 | 010 amendment B: procedure kinds on the chart (kinds, drawing, extraction/implant status rule) | yes | server +2 suites (45 / 646 tests), client +1 file (41 / 233 tests) |
| 2026-09-25 | 011 treatment-plans (plans, phases, planned procedures, state machine, amendment, clinical-hooks v2, odontogram planned layer, bulk tooth planning) | yes | server +9 suites (54 / 879 tests), client +5 files (46 / 298 tests) |
| 2026-09-25 | 012 documents (upload with signature-based type detection, local storage abstraction, privacy, metadata edit, archive/restore, encounter link, patient timeline, dental-chart tooth documents) | yes | server +10 suites (64 / 1041 tests), client +9 files (55 / 351 tests) |
| 2026-09-27 | 013 audit-bug-fixes (50 audit bugs + K1–K4; MVP v1.5: Scheduled → Checked-in, canonical phone matching, unsaved visit notes; `phone_normalized` migration) | yes | server +1 suite (65 / 1077 tests), client +7 files (62 / 460 tests) |
| 2026-09-27 | 014 workflow-shortcuts (43 audit step items, patterns P1–P6; MVP v1.6 per-user preferences; `user_preferences` migration) | yes | server +1 suite (66 / 1089 tests), client +7 files (69 / 562 tests) |
| 2026-09-29 | 015 workflow-power-tools (18 audit step items; MVP v1.7; `workflow_power_tools` migration) | yes — merged 2026-09-29 (`cc95b894`) | server 73 suites / 1189 tests, client 71 files / 653 tests |
| 2026-09-30 | 018 guided-visit (MVP v1.11; client only + `encounter_id` on plan summaries; kit `StepBar`, `useScrollSpy`, inline chart, `VisitSummaryCard`) | yes (`git merge --no-ff`) | server +0 suites (85 / 1352 tests), client +5 files (92 / 872 tests) |
| 2026-09-30 | 019 periodontal-charting (MVP v1.12; `perio_charting` migration with a permission data step; `shared/perio.ts` + client mirror; keyboard entry grid, graph, summary, compare, lifecycle, timeline, visit entry point; lazy perio pages) | yes — merged 2026-09-30 (`8e1eb028`) | server: see the server pass; client 97 files / 924 tests |
| 2026-09-30 | 017 clinical-findings (MVP v1.10; `clinical_findings` migration with a permission data step; kit `Combobox`; catalogue module + admin page) | yes (`git merge --no-ff`) | server +12 suites (85 / 1350 tests), client +5 files (85 / 813 tests) |
| 2026-10-01 | 020 front-desk-intake (MVP v1.15; `visit_intake` migration with three CHECKs and a permission data step; `shared/intake.ts` + client mirror; intake on the appointment and in the visit on one record; follow-up list from registered sources; `IntakeDialog`, `IntakeValues`, `AppointmentIntakeSection`, `EncounterIntakeCard`, the summary row, the lazy `FollowUps` page) | yes — merged 2026-10-01 (`66dc8a61`) | server +7 suites (99 / 1637 tests), client +6 files (103 / 1015 tests) |
| 2026-09-29 | Side task (not part of 015): `time_format` preference (MVP v1.8) — every time shown 12-hour with AM/PM by default, 24-hour switch in the header; storage/API stay HH:mm. `<input type="time">` fields stay native (they follow the OS/browser locale) | yes — merged 2026-09-29 (`38563aa8`) | server preferences tests, client 73 files / 663 tests |
| 2026-09-29 | Side task: kit `TimeField` (hour/minute/AM-PM Selects, or hour/minute in 24-hour) replaces all 10 native `<input type="time">` (branch hours dialogs, provider schedule) so time entry follows the `time_format` preference; value stays HH:mm, emits '' until complete | yes — merged 2026-09-29 (`38563aa8`) | client 74 files / 675 tests |
| 2026-10-06 | 021 clinical-depth-patient-hub US14 (clinical data exchange: `clinical_exchange` migration — `ClinicalImportStatus`/`ClinicalImportFormat`, `clinical_imports`, nullable `clinical_import_id` + CHECK; anonymise/fhir/csv; export routes for patient/perio/cohort; import preview/apply/discard through the dental repository) | yes — merged 2026-10-06 (`2c0b701a`) | server +5 suites (48 tests); client +5 files (15 tests) |
| 2026-10-06 | 021 US15 (research analytics: `shared/perio-research.ts` — surface areas, ICC(2,1), Bland-Altman, Pearson, chi-square; calibration/change/surface-area routes; `microbiology` module on the existing `microbiology_samples` table; `MicrobiologyCard`, `PerioResearch` page, lazy `Perio3DView` with `three`) | yes — merged 2026-10-06 (`2c0b701a`) | server +3 suites (54 tests); client +3 files (9 tests) |
| 2026-10-06 | 021 T145-T148 cross-cutting pass: fixed a real FHIR R4 bug (`Condition.bodySite` must be an array, not a single `CodeableConcept`); added 021's new permission pairs to the §20 auth-matrix replay (`server/tests/rbac/matrix.test.ts`); full server suite (~140 suites / ~2700 tests) and client suite confirmed green in batches; migration rehearsal on a scratch DB confirmed idempotent, system-roles-only grants | — (verification only) | — |
| 2026-10-07 | 022 services-billing-payments | yes (2026-10-08) | server 161 suites / 3105 tests, client 199 files / 1819 tests |
| 2026-10-08 | bugfix/no-charge-visits (owner decision: no empty drafts; no-charge visits; visits to invoice; MVP v1.17 §12 rule 27; migration `20261008090000_no_charge_visits`) | yes (2026-10-08, after the browser walk) | server 165 suites / 3203 tests (full run) + `tests/shared/time-zone-day.test.ts` (2, run alone); client 202 files / 1868 tests (1 pre-existing skip) |
| 2026-10-08 | 023 communication-center (MVP v1.18; migrations `communication` + `message_send_params`; templates, automations, manual/automatic messages, send worker, consent, Messages page, notifications, WhatsApp webhook) | yes (2026-10-08, after the browser walk) | server 187 suites / 3670 tests, client 211 files / 2057 tests (1 pre-existing skip) |
| 2026-10-08 | bugfix/tenant-isolation (hotfix, SaaS overview Appendix B 1/4/6: client-supplied branch ids scoped to the caller's organisation; per-organisation uniqueness of patient / appointment / visit / plan numbers, migration `20261008120000_tenant_numbering`; Cairo fonts tracked in git) | yes — merged 2026-10-08 (`54da1e95`) | server +2 suites (189 / 3727 tests, full run); client unchanged (build checked: the fonts ship in `dist/fonts/cairo`) |
| 2026-10-08 | 024 segmentation-consent (MVP v1.19; migration `20261008130000_segmentation`; segment builder + preview, saved segments, CSV export, campaigns with runner / tracking / cancel, marketing window, consent method + registration choices, WhatsApp STOP replies) | yes (2026-10-08, after the browser walk) | server 208 suites / 4133 tests (+1 skipped perf suite), client 224 files / 2253 tests (1 pre-existing skip) |
| 2026-10-09 | 025 reporting-dashboard (MVP v1.20; migration `20261008140000_reporting_indexes`; Today at a glance, finance dashboard, Reports — revenue / patients / appointments / outstanding, scopes, CSV, print; visits dated by the local day) | yes (2026-10-09, after the browser walk) | server 225 suites / 4476 tests (+1 skipped perf suite), client 244 files / 2526 tests (1 pre-existing skip) |
| 2026-10-11 | 026 pilot-readiness (MVP v1.21; migration `20261009120000_pilot_readiness`; cookie sessions, hardened front door, observability, S3 storage + backups, deploy images/topology, CI + E2E critical path, pilot-plus performance budgets, client connection states, patient import, Help guide, demo clinic, operator runbooks) | yes (2026-10-11, `git merge --no-ff`) | server 265 suites / 4797 tests (+2 skipped perf/S3 suites), client 262 files / 2634 tests (1 pre-existing skip) |
| 2026-10-12 | 027 platform-core (MVP v1.22; migrations `platform_core_enum`, `platform_core`, `platform_campaign_reason`; tenancy hardening, tenant lifecycle, per-clinic channels incl. Embedded Signup, platform realm + operator console `admin/` + `packages/ui`, usage, support tools, health, platform audit) | yes — merged 2026-10-14 (`4f8613c4`) | server: platform 200+, channels, webhooks, security, rbac matrix 1333 green in batches; admin 87; packages/ui 145; client shards green |
| 2026-10-18 | 028 platform-commerce-growth (MVP v1.23; migrations `commerce_growth_enum`, `commerce_growth`, `row_level_security` + later additions; row-level security with `clinic_app` / `clinic_bypass`, 20-module registry and entitlements, plans, limits, flags, trials, Owner/Admin second factor, support sessions, operator passkeys, specialty registry, leads, demand and funnel, announcements) | yes — merged 2026-10-18 (`402b4cb4`) | server 357 suites / 6 673 tests, client 2 568, admin 212 (all green); e2e specs written, not run |
| 2026-10-19 | bugfix/reception-flow (owner's reception walk: US-REC-03 booking and US-REC-04 walk-in check-in showed an empty doctor list — doctors added without *Provider* (and the seed's doctors) could never be booked and no screen could fix it: the switch is now in Users → *Edit roles*, on by itself when the Doctor role is given, the dialogs explain an empty list, the seed marks its doctors; the dashboard's queue and the appointment waitlist were both «قائمة الانتظار» — now «غرفة الانتظار» / «قائمة انتظار الحجز», with a link and count from one to the other; Dashboard, Appointments, Waitlist, Follow-ups and Visits are one sidebar entry with tabs across the top) | yes (2026-10-19, `git merge --no-ff`) | clinic 260 files / 2 604 (1 existing skip), lint/typecheck/build clean |
| 2026-10-20 | 032 subscription-billing (MVP v1.27; migrations `20261020090000_status_cause_payment_failed`, `20261020100000_subscription_billing`, `20261020110000_subscription_permissions`, `20261020120000_einvoice_chains_rename`; Owner Subscription page on a sandbox hosted payment page, signed and replay-safe gateway callbacks, hourly billing run with dunning 1/3/7 + 14-day grace, bank-transfer invoices, ZATCA Phase 2 chain on a sandbox provider, console Subscriptions / Invoices / Revenue) | yes (2026-10-20, `git merge --no-ff`) | server 410 suites / 7 232 tests (10 skipped), clinic 265 files, console 231, kit 29 files, site 6 files (all green); lint/typecheck/builds clean; migration safety + drift clean; headless walk 9/9 |
| 2026-10-20 | 033 landing-experience (MVP v1.28 §26 G27–G32; no migration; dark journey with a 2.5D body explorer and zoom, workspace scenes from included coverage, real tour screenshots from the demo showcase, live registry with cache invalidation and Cache-Control, twelve not-yet specialties, new journey events and funnel steps, console coverage keys / anchors / *View on site*, WOFF2 Cairo) | yes (2026-10-20, `git merge --no-ff`) | server 413 suites / 7 254 tests (10 skipped), clinic 265 files / 2 640, console 233, kit 191, site 65 (all green); lint/typecheck/builds clean; home JS 83.3 KB gzip; Lighthouse mobile ar 97/100/100/100 (LCP 2.4 s), en 98/100/100/100 (LCP 2.3 s); headless walk 19/19 |
| 2026-10-19 | 031 public-site-onboarding (MVP v1.26; migrations `20261019110000_user_status_invited`, `20261019120000_public_site_onboarding`; `landing/` Astro site, `/api/public` with proof-of-work bot check and limits, self-service sign-up → trial clinic, onboarding checklist, staff invitations, funnel visitor steps, third Caddy site) | yes (2026-10-19, `git merge --no-ff`) | server 374 suites / 6 642 tests (10 skipped), clinic 263 files / 2 624, console 224, kit 191, site 33 (all green); lint/typecheck/builds clean; migration safety + drift clean; Lighthouse mobile ar 94/100/96/100, en 97/100/96/100; headless walk 10/10 |
| 2026-10-19 | 030 dark-mode (MVP v1.25; migration `20261019100000_platform_admin_theme`; kit dark token set + light islands, theme module and pre-paint script, clinic `theme` preference + user-menu switch, console theme column + header menu, AA contrast corrections; fixed `check-migration-safety.mjs` paths) | yes (2026-10-19, `git merge --no-ff`) | server 364 suites / 6 553 tests (10 skipped), clinic 258 files / 2 594, console 223, kit 29 files (all green); lint/typecheck/builds clean; migration safety + drift clean; headless first-paint probe 5/5 |
| 2026-10-21 | bugfix/project-audit (whole-system audit after 032 + live walk; MVP v1.29 §6 rule 26, §7 rule 8, §20 (a), App. B webhook limits; migration `20261020130000_platform_invoice_period_key`; 52 register findings — 9 P1 / 35 P2 / 6 P3 fixed — and 22 walk findings — 17 fixed; Codex follow-ups merged; report `docs/audits/2026-10-19-project-audit.md`) | yes (2026-10-21, `git merge --no-ff`) | server 87 folders/files green (large folders re-run file by file after Jest ran out of memory on this machine), client 269 files / 2 686 tests, console 29 / 241, kit 30 / 210, landing 12; lint, typecheck, builds within budget, migration safety and drift clean; `npm audit` 0 high. Not run: Playwright e2e and the CI backup drill (Docker memory) |
| 2026-10-22 | 034 tenant-lifecycle-domains (MVP v1.30 §25 part 4 L1–L20, §6 rules 26–27, §5; migrations `20261021090000_organization_status_deleted`, `20261021100000_tenant_lifecycle`; whole-clinic export, scheduled deletion with a tombstone and status `deleted`, PDPL data-subject requests, address names with history, clinic addresses with hand-over, verified custom domains with on-demand certificates (`/internal/tls-ask`), daily lifecycle job, console Data tab and restore drills; merged on top of the project audit) | yes (2026-10-22, `git merge --no-ff`) | server 431 files / ≈7 300 tests (10 conditional skips), clinic 273 files / 2 707 (1 existing skip), console 30 / 247, kit 30 / 210 (all green, server in chunks with a recycled worker); lint/typecheck/builds clean (bundle 258.4 / 267 KB); migration safety + drift clean; headless walk 22/22 (found and fixed the console Data tab 500 on a ready export) |
| 2026-10-23 | 035 identity-memberships (MVP v1.31 §6 Identity entity, rules 28–33; migration `20261022100000_identity_memberships` with a tested rollback `prisma/rollback/20261022100000_identity_memberships.sql`; one sign-in per person with a membership per clinic, the clinic chooser after sign-in, *Switch clinic*, one password / lock-out / second factor per person, invitations of an existing account, the person's own sign-in e-mail, the console's people list and shared-factor reset, `identity-check` CLI; merged on top of the 034 review) | yes (2026-10-23, `git merge --no-ff`) | server 435 files / 7 304 tests (10 conditional skips), clinic 275 files / 2 720 (1 existing skip), console 30 / 250, kit 30 / 210, site 12 / 65 (all green, server in chunks with a recycled worker); lint/typecheck/builds clean (bundle 259.6 / 267 KB); migration safety + drift clean; `rls-check` clean as `clinic_app`; headless walk 17/17 as `clinic_app` (found and fixed a staff e-mail look-up that relied on row-level security alone) |
| 2026-10-23 | 038 dermatology-module (MVP v1.34 §27 *Specialty Modules — Dermatology*, DM1–DM11; migration `20261023120000_dermatology_module` with data steps — grants, plans, flag, registry requested → beta; the second specialty **in beta**: body map of lesions on BAD body sites, observations with ABCDE warning signs and a manual concern flag, photographs as documents behind a three-choice photo consent with side-by-side compare, biopsies tracked until the patient is told (follow-up list + overdue alert), laser / cryotherapy / injection settings, courses on plans, bilingual lesion summary and consent form; `shared/specialty-seeders.ts` seeds a specialty's catalogue and services once per clinic) | yes (2026-10-23, `git merge --no-ff`) | server 440 files / 7 480 tests (10 conditional skips), clinic 277 files / 2 736 (1 existing skip), console 30 / 250, kit 30 / 210, site 13 / 91 (all green, server in chunks with a recycled worker); lint/typecheck/builds clean (clinic bundle 259.7 / 267 KB — dermatology is its own lazy chunk; console 194.8 / 200 KB); migration safety + drift clean; `rls-check` clean as `clinic_app` (six new tables under forced policies); headless walk 30/30 as `clinic_app` (found and fixed: dental clinics would have seen the Skin tab through the read-only records module; the hub's skin chip did not follow changes) |
| 2026-10-23 | 040 text-suggestions (MVP v1.36 §3 *Text Suggestions Amendment* S1–S10, §19, §20; migration `20261023140000_text_suggestions` — table under forced RLS + the `text_suggestions` grants data step; a *Suggestions* button on every long free-text field (fourteen kinds of field), clinic-wide and personal suggestions in both languages, insert at the cursor or on a new line, *Save current text as my suggestion*, *Administration → Text suggestions*, bilingual starter set seeded insert-only on every creation path and at boot; kit FormField `action` / Textarea `labelAction`) | yes — merged 2026-10-24 (`01101ef4`, with the final walk) | server 84 suites / 2 669 tests on `clinic_system_040_test` (new `tests/text-suggestions` 4 / 22 and the grants replay; architecture file by file, rbac matrix 1 579, isolation, rls, tenancy, config, locales, audit, organizations, modules, entitlements, support-sessions, tenant export / deletion, seed callers, provision, signup — all green); server typecheck + lint clean, migration safety + drift clean; clinic 288 files / 2 811 tests (1 existing skip), kit 31 / 214; clinic typecheck + lint clean, build:check 265.5 / 267 KB (the dialog is its own lazy chunk) |
| 2026-10-23 | bugfix/reception-notes + 037 reception-decisions (the tester's reception and doctor notes of 2026-10-19 to 10-22, `docs/feedback/2026-10-22-reception-notes.md`; branch fixes: walk-in check-in no longer picks a doctor silently, the waiting room for another day (look-up only), compact cards (1366×768 without scrolling), *Take payment* on a finished visit's draft, plan invoices name the plan's doctor, several visit services cancelled at once, workspace tabs wrap; 037 = the owner's D1–D6, MVP v1.33 §12 rules 28–32, §7 rule 13, §8 rule 21, §9 rule 16, §15, §20; migration `20261023100000_front_desk` — `invoices.appointment_id` with a partial unique index, `patients.national_id_type`, `organizations.max_discount_pct`, the `invoices:discount` data step) | yes (2026-10-23, `git merge --no-ff`, after 035 and 038) | server 4,699 tests in 125 runs on `clinic_system_037_test` with master (035 + 038) merged in — billing, reports, architecture, appointments, encounters and cli file by file, 33 folders incl. 038's derm / follow-ups / entitlements; server typecheck + lint clean; client 284 test files in 4 shards, typecheck, lint, build:check green |
| 2026-10-23 | 039 payment-before-waiting-room (MVP v1.35 §8 rule 22, §12 rule 33, §15, §18, §20 note; the owner's missing story — the patient pays before the waiting room; migrations `20261023130000_appointment_status_awaiting_payment` (enum value on its own) and `20261023150000_checkin_payment` — `organizations.checkin_payment_required` (default true) / `checkin_payment_rule` (full_share / any_amount), `appointments.unpaid_admission_reason`; status *Awaiting payment*, the check-in gate seam `shared/checkin-payment.ts`, admission after payment or a zero-share issue, `POST /appointments/:id/admit-unpaid`, the Today board's *At the desk — awaiting payment*, Billing settings toggle + amount) | yes — merged 2026-10-24 (`01101ef4`, with the final walk) | server 108 files one by one on `clinic_system_039_test`: 2 994 passed, 14 failed — all in `cli/demo-clinic` / `demo-showcase`, the base branch's demo payment rounding (73cafc1), not 039; typecheck + lint clean; client 104 files / 992 tests (1 existing skip), typecheck, lint clean, build:check 265.2 / 267 KB (+1.1 over the base) |
| 2026-10-18 | 029 production-observability (MVP v1.24, no migration — logs live outside the application database; `shared/log/{events,error-fields,route,outbound,jobs,heartbeat,process}.ts`, extended `shared/redact.ts`, platform drill route `health:drill`, `deploy/observability/*` optional Loki + Alloy + Grafana stack, `admin` Health page drill button) | yes (2026-10-18, `git merge --no-ff`) | server 362 suites / 6 532 tests (10 skipped: S3/MinIO-only, segmentation perf), admin 216 (all green, folder by folder); lint, typecheck, builds, migration safety clean; SC-003 debug sweep 0 hits; D14 perf within budget; all seven alerts drilled on a staging stack |
| 2026-10-26 | 043 pilot-blockers (Wave 0 of the 2026-10-25 production readiness audit, MVP v1.41; no migration: the backup image builds (per-Dockerfile allow-list) and `deploy.sh` stops without backups; dump + manifest from one snapshot; `restore.sh` onto a new server with guards, `--no-privileges`, `db-roles`, `rls-check` as `clinic_app`, documents from `--files`; libpq-safe database URLs (found here: `?schema=public` broke every backup); `rehearse-local.sh`; Express 5.3 / body-parser 2.4, multer 2.5, nodemailer 10.2; one tooth notation on screens and prints; medical notes as an alert; `BACKUP_HEARTBEAT_URL` required + backup / disk / readiness alert rules; `identity-check` through the bypass role; ten runbook fixes) | yes (2026-10-26, `git merge --no-ff`, f59e103 — on the owner's go) | server 321 processes / 7,949 tests (10 conditional skips), `npm audit --omit=dev` 0 high; clinic 300 files / 2,908 (1 existing skip), build:check 252.8 / 267 KB; console 30 / 253, build:check 195.9 / 200 KB; kit 31 / 219; site 13 / 91 + build; lint and typecheck clean everywhere; local backup → restore rehearsal passed |
| 2026-10-27 | 044 launch-blockers (Wave 1 of the 2026-10-25 production readiness audit, MVP v1.42; migrations `20261026100000_platform_einvoice_provider`, `20261026110000_waiting_displays` (forced RLS), `20261026120000_platform_payment_applied` — all additive: hall-screen links for the waiting-hall TV, never a staff session (TEN-01); WhatsApp webhooks for hand-connected numbers (app secret required, address + verify token in the console) and for Embedded Signup numbers (shared route on with `META_APP_SECRET`), a number's route acts on its clinic only (MSG-01/02/06); a confirmed platform payment applied — never charged again — and an upgrade charge without an answer resumed under its own key (FIN-01/02); no *Tax invoice* from the e-invoicing sandbox in production (FIN-03); certificate / queue alerts and a paging webhook; a hardened CI workflow, still off; browser journeys + three bugs they found) | yes (2026-10-27, `git merge --no-ff` — on the owner's go) | server 336 processes / 7,718 tests (10 conditional skips; 8 units that timed out under memory pressure re-run alone: 21 / 21 green); clinic 302 files / 2,916 (1 existing skip), build:check 252.8 / 267 KB; console 30 / 257, build:check 196.4 / 200 KB; kit 31 / 219; site 13 / 91 + build; lint and typecheck clean everywhere; migration safety OK (3 additive migrations); e2e on the real built images: 10 passed (`specs/044-launch-blockers/evidence/e2e-run.txt`) |
| 2026-10-27 | 045 three-decimal-currencies (audit 2026-10-25 FIN-04, the owner's choice of full support; MVP v1.43 §12 rule 36, §19; migration `20261027100000_money_three_decimals` — 42 clinic money columns widened to `numeric(13,3)`, additive: KWD / BHD / OMR / JOD clinics price, bill, collect, report, export and message in fils; two-decimal clinics unchanged; platform billing SAR) | yes (2026-10-28, `git merge --no-ff` — on the owner's go) | server 374 units / 7,801 tests (10 conditional skips; 12 units that timed out or lost their database password mid-run — a scratch file older than a day was cleaned away — re-run alone: all green); clinic 305 files / 2,965 (1 existing skip), build:check 253.3 / 267 KB; console 30 / 257, build:check 196.4 / 200 KB; kit 31 / 219; site 13 / 91 + build; lint and typecheck clean everywhere (no new warning); migration safety OK (one additive widening); e2e not re-run |
| 2026-10-27 | 046 reception-visit-decisions (audit 2026-10-25 Wave 2 CLN-03, CLN-12, CLN-14; the owner's answers of 2026-10-27; MVP v1.44 §8 rules 28–31, §9 rule 25; migration `20261027200000_reception_decisions` — additive: `appointments.early_from_date`, `encounters.reopened_at` / `reopened_by`) | yes (2026-10-29, `git merge --no-ff` — on the owner's go) | server 372 processes / 7,793 tests (10 conditional skips; 27 units that timed out under memory pressure re-run alone: all green, `channels/settings` needs ~85 s of set-up on this machine); clinic 305 files / 2,930 (1 existing skip), build:check 253.4 / 267 KB; console 30 / 257, build:check 196.4 / 200 KB; kit 31 / 219; site 13 / 91 + build; lint and typecheck clean everywhere; migration safety OK. The gate found two defects, fixed here: cancelling a visit whose appointment was completed by other means moved it back to Checked-in (only a reopened visit's appointment returns now — §21 Appointment cycle 2); a Today-board test still expected the old no-show call |
| 2026-10-27 | 047 branch-access (audit 2026-10-25 Wave 2 TEN-02; the owner's answers of 2026-10-27; MVP v1.45 §6 rule 35; migration `20261027210000_branch_access` — additive: `user_branches` under forced RLS filled with every member's default branch, permission `branches:access_all` granted to Owner / Admin / Accountant) | yes (2026-10-29, `git merge --no-ff` — on the owner's go) | combined local gate of 045–049 on the 049 branch (2026-10-28): server 385 processes / 7,924 tests (10 conditional skips; the 6 units fixed during the run re-run alone: green); clinic 3,025 tests (1 existing skip; 2 text-suggestion tests slow under memory pressure pass alone 15 / 15), build:check 255.6 / 267 KB; console 258, build:check 196.4 / 200 KB; kit 222; site 91 + build; lint, typecheck and migration safety clean. The gate found and fixed: follow-up rows answering an internal `branch_id`; manual and plan invoices filed in the member's active branch (now the patient's branch when the member works there); two tests updated for branch access (a doctor's CSV export defaults to their branch; the ticket tests assign the desk to its branches) |
| 2026-10-28 | 048 registration-polish (the clinic's feedback of 2026-10-27, G1; the owner's answers D1–D4 of 2026-10-28; MVP v1.46 §7 rows and rules 12 / 15, §8 rule 18, §21 Patient 6–7; no migration: kit `PersonFigure` — the man / woman figure on the gender buttons and as the picture of a patient without a photo; a date of birth never after the clinic's today — `max` on both forms, refused before sending, the server on the organisation's own day for create / update / import (the UTC-midnight bug); Arabic «قائمة الانتظار» / «قائمة انتظار الحجز», server messages included; quick registration gender required) | yes (2026-10-29, `git merge --no-ff` — on the owner's go) | combined local gate of 045–049 on the 049 branch (2026-10-28): server 385 processes / 7,924 tests (10 conditional skips; the 6 units fixed during the run re-run alone: green); clinic 3,025 tests (1 existing skip; 2 text-suggestion tests slow under memory pressure pass alone 15 / 15), build:check 255.6 / 267 KB; console 258, build:check 196.4 / 200 KB; kit 222; site 91 + build; lint, typecheck and migration safety clean. The gate found and fixed: follow-up rows answering an internal `branch_id`; manual and plan invoices filed in the member's active branch (now the patient's branch when the member works there); two tests updated for branch access (a doctor's CSV export defaults to their branch; the ticket tests assign the desk to its branches) |
| 2026-10-28 | 049 setup-readiness (owner request and decisions of 2026-10-28, Lane 3; D1 = A; MVP v1.47 §5 SR1–SR9 and the rules it amends; migration `20261029100000_setup_readiness` — `organizations` default fees nullable without default + `billing_confirmed_at`, `pending_signups.owner_is_provider`, a per-organisation data step (default 0 → not set, the confirmation from history) and a rollback script: the *Finish setup* list for every clinic (card + bar), a fee not set is not 0, only the action that needs it refused with `setup_required` and a link, the Owner as provider at creation) | yes (2026-10-29, `git merge --no-ff` — on the owner's go) | combined local gate of 045–049 on the 049 branch (2026-10-28): server 385 processes / 7,924 tests (10 conditional skips; the 6 units fixed during the run re-run alone: green); clinic 3,025 tests (1 existing skip; 2 text-suggestion tests slow under memory pressure pass alone 15 / 15), build:check 255.6 / 267 KB; console 258, build:check 196.4 / 200 KB; kit 222; site 91 + build; lint, typecheck and migration safety clean. The gate found and fixed: follow-up rows answering an internal `branch_id`; manual and plan invoices filed in the member's active branch (now the patient's branch when the member works there); two tests updated for branch access (a doctor's CSV export defaults to their branch; the ticket tests assign the desk to its branches) |
| 2026-10-29 | bugfix/setup-after-changes (owner request 2026-10-29: "any update that needs setup — users of any role, a branch — must show in the to-do"; MVP v1.47 §5 SR10, §21 *Setup readiness* 13–16; no migration, no new route or permission): the *Finish setup* list adds the required `branch_providers` (a doctor working in every active branch), lists the branches without rooms or services and the members invited and not joined or holding the Doctor role without *Is provider*, and a branch or member added after *Hide* that still needs setup brings the card back; a listed branch opens *Branches* at that branch's hours or rooms (`?branch=<id>#hours`) | yes (2026-10-29, `git merge --no-ff` — on the owner's request) | server tests/onboarding 13/13; client OnboardingChecklist, AdminBranchSettings, SetupBanner, Dashboard, ClinicDashboard, locales 93/93 + architecture, tokens, design system 33/33; server + client typecheck green |
| 2026-10-28 | 050 reception-money (the dentist's feedback of 2026-10-27, G2; the owner's answers D1–D6 of 2026-10-28, Lane 3 — H1 §20, H5 data step; MVP v1.48 §12 rules 22, 25, 37, §20; migration `20261029110000_reception_money` — index `payments (organization_id, received_by, created_at)`, permission `income:read` and a per-organisation data step (system Owner / Admin / Accountant all, Doctor own; custom roles reading invoices at the matching scope; system Receptionist `payments:read` all → own) with a rollback script: the front desk never reads the doctors' income or the insurers' money (API 403), its payment lists are its own, *My collections* + the hand-over slip) | yes (2026-10-29, `git merge --no-ff` — on the owner's go) | combined local gate of 045–053 on the 053 branch (2026-10-28 / 29, master with the setup-after-changes fix merged in): server 417 units / 8,483 tests (10 conditional skips; 17 units that timed out or lost the database or Redis under memory pressure — `localhost:5434` went through a WSL relay (the runner now uses `127.0.0.1`), and Docker restarted once — re-run alone with a 90 s hook limit: all green; `tests/onboarding` 14 / 14 after the master merge); clinic 341 files / 3,289 tests (1 existing skip), build:check 262.9 / 267 KB; console 30 / 258, build:check 196.7 / 200 KB; kit 31 / 225; site 13 / 91 + build; lint, typecheck and migration safety clean; e2e not run. The gate found and fixed: a prescription counted as a duplicate of its own course (920bb8da); tests brought up to the stack (a manual invoice filed in its patient's branch, the one *Open visit*, the *Diagnosis* section's id, the send-bill and *Prescribe* steps waiting for the page, the summary keys and the numeric-column guard with prescriptions, the lazy prescription panel); on master, the invitation test no longer reaches the machine's `localhost:3000` and the clinic-chooser test no longer matches the *Show password* button |
| 2026-10-28 | 051 doctor-visit-flow (clinic feedback of 2026-10-27, G3 points 1–8; the owner's answers of 2026-10-28, Lane 3 — H1 new rules, field and setting; MVP v1.49 §5, §8 rules 18 and 27, §9 rules 8, 10, 16, 21, 26–27, §19, §20, §21 Encounter 5–11, §22; migration `20261029120000_doctor_visit_flow` — `procedures.diagnosis_id` (FK → diagnoses, SET NULL, index) and `organizations.services_need_diagnosis` (default false), additive, no data step: *Open visit* / *Close visit*, the doctor's *Open* / *Closed visits* waiting room, one *Diagnosis* section, services linked to a diagnosis (required by the setting), one procedure per tooth, *Tooth* / *Linked to*, *Visits* with an upload per visit) | yes (2026-10-29, `git merge --no-ff` — on the owner's go) | combined local gate of 045–053 on the 053 branch (2026-10-28 / 29, master with the setup-after-changes fix merged in): server 417 units / 8,483 tests (10 conditional skips; 17 units that timed out or lost the database or Redis under memory pressure — `localhost:5434` went through a WSL relay (the runner now uses `127.0.0.1`), and Docker restarted once — re-run alone with a 90 s hook limit: all green; `tests/onboarding` 14 / 14 after the master merge); clinic 341 files / 3,289 tests (1 existing skip), build:check 262.9 / 267 KB; console 30 / 258, build:check 196.7 / 200 KB; kit 31 / 225; site 13 / 91 + build; lint, typecheck and migration safety clean; e2e not run. The gate found and fixed: a prescription counted as a duplicate of its own course (920bb8da); tests brought up to the stack (a manual invoice filed in its patient's branch, the one *Open visit*, the *Diagnosis* section's id, the send-bill and *Prescribe* steps waiting for the page, the summary keys and the numeric-column guard with prescriptions, the lazy prescription panel); on master, the invitation test no longer reaches the machine's `localhost:3000` and the clinic-chooser test no longer matches the *Show password* button |
| 2026-10-28 | 052 bill-handoff (the dentist's feedback of 2026-10-27 items 1–3; the owner's decisions of 2026-10-28, Lane 3 — H1 new rules, field, permission; H4 coverage snapshot, invoices per visit, consultation fee; H8 closes A8-2; MVP v1.50 §5, §8 rules 21 / 27, §9 rules 9, 21, 23, 28, §12 rules 13, 14, 16, 19, 27, 29, 35, 38–39, §15, §19, §20, §21 Encounter 2, Clinic Workspace 12–15, Billing 24–31, §22; migration `20261029130000_bill_handoff` — enum `InvoiceBillAs` + `invoices.bill_as` (default coverage), the live index replaced by "one draft per visit" + a plain index, `organizations.free_follow_ups` (NULL, CHECK 1–20, no default — existing clinics keep no limit, new clinics get 1 from the application), permission `invoices:send` with a per-organisation data step (system Owner / Admin all, Doctor own) and a rollback script: *Send insurance / cash bill* on an open visit, the supplementary invoice, free follow-ups, *Collected by* / *Received by*, no cancel of a billed visit) | yes (2026-10-29, `git merge --no-ff` — on the owner's go) | combined local gate of 045–053 on the 053 branch (2026-10-28 / 29, master with the setup-after-changes fix merged in): server 417 units / 8,483 tests (10 conditional skips; 17 units that timed out or lost the database or Redis under memory pressure — `localhost:5434` went through a WSL relay (the runner now uses `127.0.0.1`), and Docker restarted once — re-run alone with a 90 s hook limit: all green; `tests/onboarding` 14 / 14 after the master merge); clinic 341 files / 3,289 tests (1 existing skip), build:check 262.9 / 267 KB; console 30 / 258, build:check 196.7 / 200 KB; kit 31 / 225; site 13 / 91 + build; lint, typecheck and migration safety clean; e2e not run. The gate found and fixed: a prescription counted as a duplicate of its own course (920bb8da); tests brought up to the stack (a manual invoice filed in its patient's branch, the one *Open visit*, the *Diagnosis* section's id, the send-bill and *Prescribe* steps waiting for the page, the summary keys and the numeric-column guard with prescriptions, the lazy prescription panel); on master, the invitation test no longer reaches the machine's `localhost:3000` and the clinic-chooser test no longer matches the *Show password* button |
| 2026-10-28 | 053 prescriptions, phase 1a (clinic feedback and the owner's decisions of 2026-10-28, phase 1 — pharmacy sending is phase 2; MVP v1.51 new §28 RX1–RX13, RX15, RX20 (timeline), RX22, §3 S1, §5, §6, §7 rule 8, §9 rules 16 and 21, §16 rule 15, §19, §20, §21 Prescriptions, §22, §23, §25; migrations `20261029140000_prescriptions_enum` (two text-suggestion contexts, on their own) and `20261029150000_prescriptions` — nine enums, `organizations.prescription_paper_size` (default a5), tables `drug_catalog_items` / `prescriptions` / `prescription_items` / `prescription_diagnoses` with state CHECKs and forced RLS, data steps: permission pairs, per-organisation grants (Owner / Admin all four, Doctor read + write own + print, Assistant read + print), `core.prescriptions` on every plan, the global flag row: the visit's *Prescription* section and *Prescribe* on diagnoses, the drug catalogue with 30 dental generics, numbered immutable prescriptions, safety warnings with a recorded *Issue anyway*, the A5 bilingual print with a QR, licences on staff and clinic) | yes (2026-10-29, `git merge --no-ff` — on the owner's go) | combined local gate of 045–053 on the 053 branch (2026-10-28 / 29, master with the setup-after-changes fix merged in): server 417 units / 8,483 tests (10 conditional skips; 17 units that timed out or lost the database or Redis under memory pressure — `localhost:5434` went through a WSL relay (the runner now uses `127.0.0.1`), and Docker restarted once — re-run alone with a 90 s hook limit: all green; `tests/onboarding` 14 / 14 after the master merge); clinic 341 files / 3,289 tests (1 existing skip), build:check 262.9 / 267 KB; console 30 / 258, build:check 196.7 / 200 KB; kit 31 / 225; site 13 / 91 + build; lint, typecheck and migration safety clean; e2e not run. The gate found and fixed: a prescription counted as a duplicate of its own course (920bb8da); tests brought up to the stack (a manual invoice filed in its patient's branch, the one *Open visit*, the *Diagnosis* section's id, the send-bill and *Prescribe* steps waiting for the page, the summary keys and the numeric-column guard with prescriptions, the lazy prescription panel); on master, the invitation test no longer reaches the machine's `localhost:3000` and the clinic-chooser test no longer matches the *Show password* button |
| 2026-10-28 | 053 prescriptions, phase 1b — prescribing speed (the same feedback and decisions; MVP v1.51 §28 RX14, RX16–RX21 built as written — a 1.51 addition, no rule changed — §7, §9 rules 16 / 21, §13, §19, §20 note (g), §21 Prescriptions 6, 13, 16–19, §25; migrations `20261029160000_prescriptions_speed_enum` (`MessageTemplateType` / `MessageRelatedType` += `prescription`, on their own) and `20261029170000_prescriptions_speed` — enums `AllergyStatus` / `PregnancyStatus`, `patients.allergy_status` (default unknown) + `pregnancy_status` / `_on` / `pregnancy_due_on` (CHECK), `prescriptions.allergy_status_snapshot`, table `prescription_sets` (CHECKs, forced RLS), data step per organisation: allergy status `listed` where allergies exist, the system Receptionist's Prescriptions Print: favourite sets (chips, *Save as my set*, six dental starters, *Administration → Prescription sets*), repeat, child dosing from the intake weight, *Recent prescriptions* and *On course*, *No known allergies* and the pregnancy flag, the Receptionist's *Prescription ready* with *Print* / *Send*, *Send to patient* as one line of text) | yes (2026-10-29, `git merge --no-ff` — on the owner's go) | combined local gate of 045–053 on the 053 branch (2026-10-28 / 29, master with the setup-after-changes fix merged in): server 417 units / 8,483 tests (10 conditional skips; 17 units that timed out or lost the database or Redis under memory pressure — `localhost:5434` went through a WSL relay (the runner now uses `127.0.0.1`), and Docker restarted once — re-run alone with a 90 s hook limit: all green; `tests/onboarding` 14 / 14 after the master merge); clinic 341 files / 3,289 tests (1 existing skip), build:check 262.9 / 267 KB; console 30 / 258, build:check 196.7 / 200 KB; kit 31 / 225; site 13 / 91 + build; lint, typecheck and migration safety clean; e2e not run. The gate found and fixed: a prescription counted as a duplicate of its own course (920bb8da); tests brought up to the stack (a manual invoice filed in its patient's branch, the one *Open visit*, the *Diagnosis* section's id, the send-bill and *Prescribe* steps waiting for the page, the summary keys and the numeric-column guard with prescriptions, the lazy prescription panel); on master, the invitation test no longer reaches the machine's `localhost:3000` and the clinic-chooser test no longer matches the *Show password* button |
| 2026-10-30 | bugfix/past-day-visit-actions (clinic feedback 2026-10-30, owner request: "a previous date's visits in the waiting room must offer open visit, close visit and the patient file"; MVP v1.52 §8 rule 27; client only, no migration, route or permission): the waiting-room table on another day showed no actions at all (`WaitingTable` dropped them) and the cards had no *Close visit*; now both offer *Open visit* of a visit that exists, *Close visit* of a visit still In progress (same rule and confirmation) and *Patient file* plus the look-ups the cards had (*Open invoice*, *Receipt*, *Print prescription*); check-in, call, starting a visit, payment, intake, no-show and booking stay today's only; the other-day notice says so (en/ar) | waiting for the owner's "merge" (H1 — the spec sentence "Past days are read-only" is amended) | client typecheck + lint clean (existing warnings only); vitest 4 shards 341 files / 3,292 tests (1 existing skip); build:check 262.9 / 267 KB; not checked in a browser |
| 2026-10-30 | bugfix/diagnosis-compact-layout (clinic feedback 2026-10-30: "smaller fields, the diagnosis, chief complaint, symptoms and signs beside each other — less scrolling"; MVP v1.49 §9 rule 16 unchanged — same contents, same order; client only): the visit's *Diagnosis* section sets its four cards two by two on a wide screen (complaint beside signs and symptoms, the notes beside the diagnoses), the clinical and examination notes two lines each; one column on a narrow screen as before | yes (2026-10-30, `git merge --no-ff` — Lane 1) | client typecheck + lint clean (existing warnings only); vitest 4 shards 341 files / 3,292 tests (1 existing skip); build:check 262.9 / 267 KB; not checked in a browser |
| 2026-10-30 | bugfix/clinic-feedback-2026-10-30 (clinic feedback 2026-10-30, owner decisions the same day; MVP v1.53 §5, §10 rule 12, §12 rule 37; migration `20261030100000_services_need_diagnosis_on` — data step only): *Services need a diagnosis* on for new clinics and switched on once for existing ones; *My collections* over a period `from`–`to` (≤ 31 days, *By day*, the slip prints the period); every tooth picker opens on *Mixed* (permanent + primary whatever the age; region buttons pick the chart's teeth) | yes (2026-10-30, `git merge --no-ff` — on the owner's go) | full gate 2026-10-30: server typecheck clean, Jest 168 files / 0 failures (billing, cli, encounters, modules, organizations, platform, signup, onboarding, workspace, migrations, architecture, dental; one file per process), client typecheck + lint clean, Vitest 4 shards 341 files / 3296 tests pass (1 skipped), build:check 264.0 KB of 267 KB, migration safety OK; earlier per-file runs: server organization-diagnosis-setting 6/6, provision 16/16, signup/verify 8/8, procedure-diagnosis 18/18, organization 8/8, free-follow-ups 9/9, currency-digits 5/5, cli demo-clinic 8/8, demo-showcase 9/9, billing/collections 10/10; client MyCollections, CollectionsSlipReport, CashSummary 23/23, ToothPickerPanel 14/14; migration safety OK |
| 2026-10-30 | 054-follow-up-policy (the tester's scenario and the owner's decisions D1–D6; MVP v1.54 §5, §8, §9 rule 23, §19; migration `20261030200000_follow_up_policy`): the paid ARRIVAL decides the visit category (an appointment that reached Awaiting payment / Checked-in / In-progress / Completed, whether or not the visit was opened), fixed on `appointments.visit_category` with the policy of its day on a `follow_up_entitlements` record (a follow-up arrival records a `follow_up_redemptions` row — owner review 2026-10-31), under an advisory lock (two check-ins at once give the last free follow-up once); `follow_up_basis` on the answer and the Today card; *Follow-up policy* card (window, follow-ups or no limit, follow-up fee) on Billing settings; Finish setup item `follow_up_policy` replaces `free_follow_ups`; alert on booking, walk-in, appointment check-in; Today chip; help topic | not yet — waiting for the owner's "merge" | gate numbers: see `specs/054-follow-up-policy/quickstart.md` |
| 2026-10-31 | 056-treatment-sessions (the owner's analysis and decisions #4, #7, #10, #11 of 2026-10-30; stacked on 054; MVP v1.56 §8, §9, §11, §12, §19; migrations `20261031100000_treatment_sessions_enum`, `20261031100100_treatment_sessions`): `treatment_plans.expected_session_count` (1–50, reason when raised after acceptance, audited), `treatment_plan_id` on appointments and encounters, sessions computed (nothing stored), `VisitCategory.treatment_session` and `NoChargeReason.treatment_session`, no consultation fee for a session, *Sessions* card with *Book session*, plan picker in booking and walk-in, *Session 2/3* chip, the visit's *Session of TP-…* | not yet — waiting for the owner's "merge" | gate 2026-10-31: server Jest 178 existing files + new sessions 9 / migration 3 / arrival rule 11, all pass; client Vitest 4 shards pass, build:check 264.2 KB; migration safety OK — details in `specs/056-treatment-sessions/quickstart.md`; not verified in a browser; calendar chip not built |
| 2026-10-31 | 057-pricing-agreement (the owner's analysis and decisions #3, #11, #12 of 2026-10-30; stacked on 056; MVP v1.57 §11, §12, §19; migrations `20261031200000_pricing_agreement_enum`, `20261031200100_pricing_agreement`): `treatment_plans.pricing_mode`, table `plan_agreements` (forced RLS, exported, version 1 at acceptance), `LineKind.plan_agreement` with `invoice_items.plan_agreement_id` / `treatment_phase_id`, the accept step takes the pricing choice and validates it in the acceptance's own transaction, a fixed plan is billed by its agreement (cash only, never above the agreed total, under a row lock, credit notes and cancelled invoices free the amount), visits leave a fixed plan's planned work to the agreement, *Agreement* card, pricing control in the accept dialog | not yet — waiting for the owner's "merge" | gate 2026-10-31: server Jest 188 existing files + new plan-agreement 9 / migration 3, all pass (two long-batch flakes passed alone); client Vitest 4 shards pass (new 7), build:check 264.2 KB; migration safety OK — details and the walk in `specs/057-pricing-agreement/quickstart.md`; not verified in a browser |
| 2026-11-02 | 058-additional-cost-approval (the owner's decisions #4, #5, #8, #9 of 2026-10-30; stacked on 057; MVP v1.58 §11 rules 23-26, §12 rule 33, §19, §20; migration `20261102100000_additional_cost_approval`): table `additional_cost_requests` (forced RLS, exported, checks), `additional_costs` request / record_consent / approve / read, the request → consent → financial decision workflow (compare-and-set, the consent names the recorder and the consenter apart, an approval adds one planned item or one agreement version under the plan lock, emergency procedures held off the visit invoice until approved), withdraw, 30-day expiry step, bell notices, plan *Additional costs* card, *Pending approvals* page, visit *Pending approval* badge, help topic | not yet — Lane 3, the planner checks and merges | gate 2026-11-02: server typecheck + lint + migration safety clean; Jest one file per process, 249 files / about 4,600 tests pass (new: approval 17, emergency-expiry 8, migration 7; three existing tests updated: Admin count in the §20 matrix, the 057 rollback test undoes 058 first, link.test status-only save on a cancelled visit is 409 per C4-14); client tsc + lint clean, Vitest 4 shards pass (new 13; two architecture rules fixed: the tooth in the reader's notation, no raw button), build:check 238.3 KB; not verified in a browser |
| 2026-11-02 | audit C1 - clinical write versions (CLN-04, C4-27, C4-25; branch `bugfix/audit-c1-versions`; spec note v1.61.1 §9 rule 29, §21 Encounter 12-14; no migration): a clinical write may carry `expected_updated_at`, a record changed since answers 409 `errors.stale_write` (details code `stale_write`) and is not overwritten - patient file (allergy lists), visit notes and follow-up, findings, procedures, tooth records, treatment plans, visit and appointment intake; the check is also in the update (`where updated_at = expected`); visit complete / reopen / cancel are compare-and-set on the status read (billing hook runs once); plan present / accept / amend / cancel re-read the status inside the plan lock; web client sends the version from the record it loaded, a stale visit-notes save keeps the typed text and offers *Reload the visit* with the other save shown; a guard test refuses a clinical write call without the version | not yet - Lane 3, the planner checks and merges | gate 2026-11-02: server typecheck clean (the test project has one error from master: tests/architecture/e2e-guard.test.ts imports e2e/guard.ts outside rootDir), lint clean, regression tests first - on master's code 14 of the 16 new cases fail; Jest one file per process 247 files / 4,937 tests pass; client tsc + lint clean, Vitest 4 shards pass (new: Encounter stale case, guard test, language persistence), build:check 238.4 KB; not verified in a browser |
| 2026-11-02 | audit C2 - clinical decisions (CLN-13/D9, T2-4/D21, CLN-10/D10, C4-15/D11, CLN-08, CLN-09, CLN-06, C4-13, C4-17, C4-19, C4-24, three 043 leftovers; branch `bugfix/audit-c2-clinical`; spec note v1.61.2; migrations `20261103100000_complete_without_visit`, `20261103110000_visit_reopen_reason`, each with a rollback): an appointment with no visit is completed only by an Owner/Admin with a 3-300 character reason (staff 409 `appointment.complete_needs_visit`), kept + audited + listed in *Visits to invoice* `state=no_visit`; reopening a visit needs a reason shown with *Edited after completion*; a biopsy result not yet told keeps the alert and follow-up open; a recorded photo-consent refusal blocks photographs; duplicate detection also matches national ID and Arabic name + birth date, pickers show file number / age / ID and keep only the newest search; the visit report, CSV and import previews name the tooth notation (`tooth_fdi`/`tooth_universal`, `FDI 36, Universal 19` - no slash, i18next HTML-escapes it in a message parameter); import undo knows derm / prescription / follow-up-entitlement rows; log redaction adds note / *_reason / description / guardian name keys; linking a procedure to a planned item on another tooth warns; medical-notes alert on the appointment dialog; patient strip chips wrap | not yet - Lane 3, the planner checks and merges | gate 2026-11-02: server + client tsc clean, 140 touched server files pass one per process (new tests/clinical-c2/decisions.test.ts 9 cases; older suites updated for D9/D21), client gate below; **D12 (perio *Health* only with bleeding recorded, CLN-05) deferred** - needs nullable `PerioSite.bleeding`, a migration, the shared perio-assessment + client mirror + fixtures and the entry grid (possible C2b); red-first on master's code not run; not verified in a browser |
| 2026-10-31 | 060 desk-bill-alerts (MVP v1.60; branch 060-desk-bill-alerts, NOT merged - waits for the owner) | no | server bill-alerts 6 + matrix/auth/preference entries; client BillAlerts 6 + BillBadge 3. Gate: client shards 748/853/1020/684, build:check 264.5 KB of 267 KB. Owner walk: send a bill as a doctor, hear the chime after one click, badge on Invoices, Bills to collect view. |
| 2026-10-31 | bugfix/payment-dialog-closes (Lane 2, D8 of the 057 walk): the payment dialog opened by *Check in and pay* no longer closes on the Today board poll (an open payment dialog holds the board, boardHold.ts; closing reloads) | yes | client TodayCard.paymentPoll 1 (red on master, green with the fix); gate: client shards green, build:check 265.0 KB of 267 KB |
| 2026-10-31 | 061 vat-check-at-issue (MVP v1.61; branch 061-vat-check-at-issue, NOT merged) - Issue reads the VAT terms again and refuses a stale draft (409 invoice.vat_changed) until Refresh; Refresh re-reads them on every draft kind; a service line's tax follows its service; the issue is self-audited with vat_terms | no | server vat-at-issue 9 (red on master code: 7 failed); client Invoice.061 1, PaymentDialog +1, line dialog test updated. Gate: server billing/audit/architecture/rbac/locales 81 of 81 files passed (one per process); client 8 half-shards all green (347 files), build:check 265.0 KB of 267 KB. Owner walk: change the patient nationality or the clinic VAT after a draft, press Issue, see the message and Refresh. |

### 053 prescriptions (phase 1b) — hand-off (2026-10-28, MVP v1.51 1.51 addition — merged 2026-10-29 on the owner's go)

Tasks T025–T041 of `specs/053-prescriptions/tasks.md` (US5–US9), on top of the committed phase 1a (4057cd7a). The *(1b)*
rules of §28 are built as written; §28 records the details as built (*Built in phase 1b* notes) — no new version, no
earlier rule changed.

**Server** — migrations `20261029160000_prescriptions_speed_enum` and `20261029170000_prescriptions_speed` (above;
`-- rollback-safe` on both); `schema.prisma` in step. `shared/dose.ts` + child dosing (`isChild`, `weightFresh`,
`defaultMgPerKg`, `doseFromWeight`), `shared/prescription-safety.ts` + `allergy_unknown` (replaces the 1a info
`no_allergies`), the dated pregnancy flag and `pregnancy_confirm`, `weight_missing` / `weight_stale`, `paed_dose_range` /
`paed_daily_max` / `paed_single_max`; `shared/message-placeholders.ts` + type `prescription`, `prescription_number`,
`prescription_lines`, `verify_code`, `formatPrescriptionLines` (one line, " ؛ "); all three mirrored in the client against
their fixtures. `modules/prescription-set` (five files + constants + `prescription-set.seed.ts` — six `dental:<slug>` sets on
the dental specialty seeders; `/prescription-sets` list for the visit, `/manage`, create / edit / soft delete; personal ≤ 50,
another's 404, clinic-wide Drug Catalog Write). `modules/prescription`: new draft from `set_id` / `repeat_of` (one source,
`skipped` lines, a child's lines dosed again from the intake weight), `dosing` and `on_course` on the visit list, item
`limits` / `mg_per_kg`, `allergy_status_snapshot` at issue, the Receptionist's reach (Print without Read: issued, today's
visit, her branches — else 404), `POST /:id/send` + `/send/preview` through `messageService` (default `prescription` template
of the channel in the print language; 409 `prescription.no_template`), `prescription.summary.ts` (summary key
`prescriptions` — `recent`, `on_course`, `open_visit`) and `prescription.today.ts` (Today field `prescriptions_ready`).
`modules/message`: related type `prescription` (`findPatientPrescription`, the prescriber as `doctor_name`), the manual
routes refuse it (`MANUAL_RELATED_TYPES`); `message-template.seed.ts` six `prescription` templates. `modules/patient`:
`allergy_status` and the pregnancy flag (`patient.rules.ts` `resolveAllergyStatus` / `checkPregnancy`; 422 for the
conflicts, 400 for a day after today); patient import sets `listed`. `drug-catalog` `findBySeedKeys`; `config/permissions.ts`
Receptionist Print; support-session deny row `/prescription-sets`; tenant-tables `PrescriptionSet` DELETE; audit registry
`prescription-sets` (soft delete) and `send` self-audited; `app.ts` `/api/v1/prescription-sets`; server locales (en + ar).

**Client** — `api/prescription-sets.ts` (new); `api/prescriptions.ts` (send, preview, `set_id` / `repeat_of`, `dosing`,
`on_course`, `limits`, `allergy_status_snapshot`), `api/patients.ts` (allergy status, pregnancy fields, summary key),
`api/appointments.ts` (`prescriptions_ready`); `components/prescriptions/` new `SetChips`, `SaveSetDialog`, `ChildDoseHint`,
`SendDialog`, `RecentPrescriptionsCard`, `OnCourseChip` and changes to the editor, panel, line, labels (allergies line by
status, the flag's warnings), `IssuedCard` (*Send*) and `PrescriptionReport` (allergies line from the snapshot);
`pages/AdminPrescriptionSets.tsx` (lazy `/admin/prescription-sets`, Drug Catalog Write, Administration nav); Today —
`useTodayActions` chip *Prescription ready* with *Print prescription* / *Send prescription* (TodayCard and the waiting table
through the shared actions) and `AppointmentDialog`; patients — `PatientForm` *No known allergies* and the pregnancy flag with
its days (female only), `form-values.ts`, the hub header's *No known allergies* and *On course* chips, `OverviewTab`
*Recent prescriptions*, `PatientStrip` `onCourse`; `Encounter.tsx` (strip chip, *Record weight* → the intake card, reload on
an intake save); `NextStepsPanel` *Send to patient*; `SendMessageDialog` leaves `prescription` templates out; message type
and placeholder labels; help topics `prescriptions` (updated) and `prescription_sets` (new); en + ar for every string.

**Gate** — the feature-log row (the combined 045–053 gate on the 053 branch, 2026-10-29).

**Not verified here** — the 390 px / 1366 px checks;
the walks (`specs/053-prescriptions/quickstart.md` 1b scenarios); the e2e journeys (T039 — not written,
`docs/todo-later.md` *053*).

**Owner** — test by hand: a set printed in 3 clicks from an open visit (panel → chip → *Issue and print*); a weighed child
(e.g. 20 kg, amoxicillin 250 mg/5 mL → 12 mL; no weight → *Record weight*); *Repeat* from the hub's *Recent prescriptions*;
the Receptionist prints and sends today's prescription from the Today board in 2 clicks (and gets nothing for yesterday's);
*No known allergies* and the pregnancy flag on the patient form; get Meta to approve the WhatsApp `prescription` templates
(until then WhatsApp reaches the patient only inside the 24-hour window — SMS and e-mail work); have the clinician review the
six starter sets and the child-dosing ranges (`docs/todo-later.md` *053*).

### 053 prescriptions (phase 1a) — hand-off (2026-10-28, MVP v1.51 — merged 2026-10-29 on the owner's go)

Clinic feedback and the owner's decisions of 2026-10-28 (spec / plan / research / data model / amendment / tasks:
`specs/053-prescriptions/`). Stacked on 052. Phase 1a = tasks T001–T024 (US1–US4); phase 1b (sets, repeat, child dosing,
*Recent prescriptions* / *On course*, allergy status and pregnancy, the front desk's print and send — T025–T041) was built
next, on top (hand-off above). §28 was free (§27 was the last numbered section).

**Server** — `shared/dose.ts` (frequencies, `quantityFor`, `courseEnd`, daily mg) and `shared/prescription-safety.ts` (the
published rule table and `evaluate`), both mirrored in `client/src/components/prescriptions/{dose,safety}.ts` and tested
against one fixture each (`tests/fixtures/{dose,prescription-safety}-reference.json`, an identical copy in the client).
`modules/drug-catalog` (search with the 10 most used of 180 days on focus, the administration list `?all=true`, create /
edit / (de)activate, seeded identity locked; `drug-catalog.seed.ts` registers one seeder per dental slug — the specialty
seeder seam now takes several seeders per slug and runs each once a run). `modules/prescription` (three routers mounted in
`app.ts` before `/patients` and `/encounters`; draft create / edit with `expected_updated_at` / discard; issue =
compare-and-set + `nextSequenceTx('prescription:<year>')` + Crockford code + snapshots in one transaction; cancel, *Correct*
(self-audited new draft); `onEncounterCancelled` discards drafts; timeline type `prescription`; the letterhead travels with
the visit list and `GET /prescriptions/:id` so a doctor without Organization Read prints). Support-session deny rows,
tenant-tables DELETE for the four tables, audit registry entries, report kind `prescription`, intake
`latestWeightForPatient`, `organizations.prescription_paper_size`, 13 bilingual text-suggestion starters.

**Client** — `api/{prescriptions,drug-catalog}.ts`; `components/prescriptions/` (PrescriptionPanel lazy in the visit after
*Diagnosis*, PrescriptionEditor (the draft is created on the first drug, saved with *Save draft* or before issue), ItemRow, DrugCombobox, DiagnosisChips, SafetyWarnings, IssuedCard,
CancelDialog, labels / lines / print); `reports/PrescriptionReport.tsx` (A5 / A4, RTL in Arabic, Latin generic names,
CANCELLED mark) and `reports/qr.ts` (shared with PlatformInvoiceReport); `ReportDocument` `size` + `watermark` (the LTR A4
page style unchanged), `ReportMenu` `category`; *Prescribe* on diagnosis rows, *Print prescription* in Next steps, the summary
row, the visit report section; `pages/AdminDrugs.tsx` (`/admin/drugs`, Drug Catalog Write, Administration nav); licence and
specialty in `UserDetailsDialog`, clinic licence and paper size in `AdminOrg`; help topics `prescriptions` / `manage_drugs`.

**Gate** — the feature-log row (the combined 045–053 gate on the 053 branch, 2026-10-29).

**Not verified here** — the 390 px / 1366 px checks; the
browser walks (quickstart scenarios in `specs/053-prescriptions/quickstart.md`); e2e has no prescription journey yet (T021 —
`docs/todo-later.md` *053*).

**Owner** — merge after 052 on your go (the gate is green); have a named clinician review the drug list, doses and the safety
table (`docs/todo-later.md` *053*) — until then the console's global flag `core.prescriptions` can keep the module off; add
your licence number (Administration → Users → staff details) and the clinic's licence (Administration → Organisation) before
issuing.

### 052 bill-handoff — hand-off (2026-10-28, MVP v1.50 — merged 2026-10-29 on the owner's go)

The dentist's feedback of 2026-10-27 items 1–3 (design brief `specs/052-bill-handoff/research.md`), the owner's decisions of
2026-10-28 (final; the free-follow-ups default overrides the spec draft). Spec / plan / tasks / amendment / quickstart:
`specs/052-bill-handoff/`. Stacked on 051 (and 045's money helpers, 047's branch scope, 049's *Finish setup*, 050's Payments
Read (a)) — merge 046–051 first. Renumbered to the next free numbers: §9 rule **28**, §12 rules **38–39**, §21 Billing
**24–31**, Clinic Workspace **12–15**; migration timestamp after 051's.

**Written by the agent** (tests first; none run — the agent had no test runner; see *Gate*)
- **Send the bill** (§12 rule 38, §9 rule 28) — `POST /encounters/:encounterId/bill` `{ bill_as }`, new §20 pair
  `invoices:send` (Owner, Admin all; Doctor (a); module `core.billing`). `invoice.service sendVisitBill`: open visits only
  (closed → 409 `invoice.visit_closed`, cancelled → 409, inactive patient → 409, another doctor / branch → 404); the visit's
  invoices locked (`repo.lockVisitInvoices`, `FOR UPDATE`) then the patient's billing lock — the lock order of *Refresh* and
  re-completion, so the two never deadlock: the draft is rebuilt with the route (hand lines and the
  invoice discount kept; emptied → cancelled `invoice.nothing_to_bill`, `cancelled: true`), else a new draft (201), a
  supplementary draft while the visit's invoices are issued, the newest `unchanged` (+ `billing.route_frozen` for another
  route), or 409 `invoice.nothing_to_bill_reason.{covered_by_plan,paid_at_check_in,free_follow_up,no_fee}` (nothing stored;
  an undecided fee → `setup_required`). Self-audited (`audit.registry` encounters `selfAudited` + `bill`). The visit and the
  appointment never move.
- **Route** (§12 rule 16) — `invoices.bill_as`; `snapshotOn(…, billAs)` (cash = no insurer, copay or file discount);
  `snapshotColumns` written by every draft path; *Refresh*, re-completion and *Close visit* keep it; `PUT /invoices/:id`
  `bill_as` on a draft (Invoices Create; `routeSnapshot` → re-snapshot + re-price; issued → 409).
- **Supplementary invoice** (§12 rule 39, A8-2) — index `invoices_encounter_draft_key` (one draft per visit) + plain index;
  `encounterLines` leaves the consultation off when another live visit invoice exists (`hasOtherVisitInvoice`; `except` takes
  several invoices); `draftOnCompletion` → `redoDraft` / `draftOrReason` / `supplementOnCompletion`; `invoiceForEncounter`
  makes a supplementary draft for unbilled work; `assertConsultationDecided` never waits on a supplementary one; plural
  readers: `shownInvoice` (draft → newest owing → newest) for the completion, `todayInvoices` (+ `source`),
  `todayBillingStates`, `visitConsultation` (the invoice holding the consultation line), `waiveVisit` (any live invoice),
  *Visits to invoice* `stale_draft` (+ open visits, `encounter_status`, the draft first).
- **Free follow-ups** (§5, §9 rule 23) — `organizations.free_follow_ups` (1–20, NULL = no limit); `visitCategoryFor`
  `freeFollowUps` + history `has_procedures` (`findVisitHistory` counts completed services); every caller passes the setting
  (new visit, booking answer + `free_follow_ups`, board); `PUT /organizations/:id` accepts it; new clinics get 1
  (`NEW_CLINIC_FREE_FOLLOW_UPS` in `createOrganization`, `provisionTenant`, `scripts/seed.ts`), existing clinics keep NULL and
  see the recommended *Finish setup* item `free_follow_ups` (`/admin/org`).
- **Collected by / Received by** (§12 rule 35) — `GET /encounters/:encounterId/billing` (`visitBilling`: rows → invoice by line
  or plan chain, `can_bill_insurance`, `unbilled_count`, `bill_out_of_date`, `collected_by` per person net of refunds — `null`
  without Payments Read); invoice detail payments `received_by_user`.
- **Cancel guard** (§12 rule 19) — clinical-hooks `beforeEncounterCancel` run inside `cancelEncounter`'s `updateAlongside`
  transaction; `invoice.hooks` → `assertVisitCancellable` (locks the visit's invoices; issued and not fully credited → 409
  `encounter.has_issued_invoice` with the number).
- **Client** — `Encounter.tsx` *Services*: *Send insurance bill* / *Send cash bill* (or *Send bill*), the sent bill's chips,
  *Open invoice*, *Send again* with "Services not on the bill: n"; `VisitServicesCard` *Collected by* column
  (`CollectedByCell.tsx`, kit `Modal` list); `Invoice.tsx` *Bill as* switch on a draft + "Billed as cash" line + *Received by*;
  `BillingTab` *Received by*; `useTodayActions` *Bill sent — …* with *Open invoice* / *Take payment* on an In-progress card
  (card and waiting table); `AdminOrg` *Free follow-ups in the window*; Finish setup item label; help topic `complete_visit`.

**Independent review (T040, a fresh agent reading the code only)** — fixed: a re-completion over an emptied supplementary draft
worked out the rule-27 reason as if the visit's issued first invoice were "billed elsewhere" (stored *covered by plan* / *free
follow-up*, answered *No charge*) — `redoDraft` now reasons over all of the visit's invoices and answers with the first invoice
(new case in `supplementary-invoice.test.ts`); `sendVisitBill` took the billing lock before the invoice rows (the reverse of
*Refresh* / re-completion — a deadlock) and now also reads the visit's status again inside its transaction; a completion racing a
*Send* re-reads the visit's invoices under the billing lock (`completionFor`), and a draft issued as the visit closes falls
through to the supplementary path. Left as known edges (`docs/todo-later.md` *052*): the first invoice cancelled while a
supplementary one stands — a rebuilt first invoice has no consultation line (the rule-35 row shows *Not on invoice*; the desk adds
it); "fully credited" counts credit notes only (FR-017 as written), so a credited invoice whose payment is not refunded yet lets
the visit be cancelled (the credit due stays on the patient); a cancel committing in the milliseconds between a first *Send*'s
status read and its commit can leave a draft on a cancelled visit (it can never be issued or refreshed).

**Gate** — the feature-log row (the combined 045–053 gate on the 053 branch, 2026-10-29).

**Not verified here** — the 390 px / 1366 px checks;
the browser walks; e2e `reception.spec.ts` gained no *Send bill* step yet (`docs/todo-later.md` *052*).

**Owner** — merge after 051 on your go (the gate is green); your clinic existed before v1.50, so set *Free follow-ups in the
window* to 1 in *Administration → Organisation* (`docs/owner-actions.md`); the walk of `docs/todo-later.md` *052* with the
dentist.

### 051 doctor-visit-flow — hand-off (2026-10-28, MVP v1.49 — merged 2026-10-29 on the owner's go)

Clinic feedback of 2026-10-27, G3 points 1–8 (design brief `specs/051-doctor-visit-flow/research.md`), the owner's decisions
of 2026-10-28 (final). Spec / plan / tasks / amendment: `specs/051-doctor-visit-flow/`. Stacked on 050 (and 045's money
helpers) — merge 046–050 first. The spec's §9 rules 26–27 were still free in v1.48 (§9 ended at rule 25), so they kept their
numbers; §21 *Encounter* gained rows 5–11.

**Written by the agent** (tests first; none run yet — the gate is the owner's next step, see *Gate*)
- **Open visit / Close visit** (§8 rule 27, §9 rule 8) — `useTodayActions` has one *Open visit* (start, or resume on 409, a
  Checked-in patient — providers; open an In-progress visit; open a completed one read-only with Encounters Read and its
  scope; never while Awaiting payment) and *Close visit* on an In-progress row (providers, Encounters Update with its scope, a
  kit `Modal` confirmation → `POST /encounters/:id/complete`, toast, board refresh; an empty visit shows the server's
  refusal). The label key `appointments.actions.start_visit` is gone (`AppointmentDialog`, `PreVisitPanel`, `PatientHub`
  read *Open visit*); `encounter.actions.complete` reads *Close visit* / «إغلاق الزيارة», its confirmation names the invoice
  and *Treatment finished*.
- **Doctor's waiting room** (§8 rules 18, 27) — `isDoctorBoard` (todayGroups.ts): a provider whose Appointments Read is own.
  `WaitingTable` opens on *Open* (awaiting payment, waiting, in chair) beside *Closed visits (n)* and *All*; `TodayBoard` folds
  *Done* behind *Show closed visits (n)*. Reception, the Owner and the Admin keep *All* and every group (they take payments on
  *Done* rows) — the owner may want the treating Owner on the doctor's view too (`docs/todo-later.md` *051*).
- **Diagnosis section** (§9 rule 16) — `Encounter.tsx` sections `history, diagnosis, procedures, chart, skin, perio, plan,
  documents, summary`; `?panel=complaint|findings` open *Diagnosis*; an open visit and the strip's intake open it; the section
  holds the intake, the chief complaint, `EncounterFindingsCard kinds={['symptom','sign']}`, the notes with one *Save notes*,
  and `EncounterFindingsCard kinds={['diagnosis','chronic_condition']}` (new `kinds` / `title` / `searchLabel` props). Mark =
  a diagnosis-kind finding (`visitSteps`); count = all findings. Help topic `record_diagnosis` replaces
  `record_complaint_notes` + `record_findings`.
- **Services and diagnoses** (§9 rule 26) — server: `diagnosis_id` on create / update (validator, `PROCEDURE_CREATE_FIELDS`),
  `assertDiagnosisLink` (diagnosis kind, same patient, not removed, visit not cancelled, own scope → this visit or the
  caller's), `errors.procedure_diagnosis_required` with the setting on (an edit may change, not clear; status-only cancel
  free; an unchanged link is not re-checked), `removeDiagnosis` → 409 `errors.diagnosis_linked_to_service` `{ services }`,
  `GET /encounters/:id` + `services_need_diagnosis`, `earlier_diagnoses` (in progress only, reader's scope, ≤ 50), procedures
  carry `diagnosis`. Client: `DiagnosisPicker` (this visit's then earlier visits' diagnoses, `autoPickDiagnosis` by tooth →
  only one, the reminder, *Open Diagnosis*, inline *Add diagnosis*), `ProcedureDialog` props, the Services reminder Alert,
  `AdminOrg` toggle *Services need a diagnosis*.
- **One procedure per tooth** (§9 rule 27) — server `quantity_per_tooth` (field `quantity`) for a toothed non-spanning new
  procedure above 1, an edit raising a toothed row or setting a tooth on a row above 1; older rows kept. Client: the box reads
  *N (one per tooth)* (read-only), each per-tooth save quantity 1; spanning work, toothless services and older multi-unit rows
  keep the box. `VisitServicesCard` *Tooth* (`toothWithSurfacesOf` / covered teeth / "—") and *Linked to* (code, name in the
  reader's language, *Earlier visit*), the tooth in the *Cancel selected* list.
- **Visits** (§9 rule 16) — `PatientVisitHistory` lists this visit first (*This visit*), counts every row, and offers *Add photo
  or X-ray* (`FileTrigger` beside the row's link → `DocumentUploadDialog` with that visit, category X-ray, the picked files)
  to Documents Upload holders on rows that are not cancelled.
- **Migration** `20261029120000_doctor_visit_flow` — additive (two columns, one FK `ON DELETE SET NULL`, one index); no data
  step, no new table / permission / route / audit entry (the link rides the audited procedure writes, the setting the
  organisation update). Demo CLIs link their services to the diagnoses they record (`demo-clinic`, `--showcase`).
- **Left for 052** — *Send cash / insurance bill* beside *Close visit*: the Services billing slot
  (`data-testid="visit-services-billing"`) and the row actions are unchanged; *Close visit* = `POST /encounters/:id/complete`.

**Gate** — the feature-log row (the combined 045–053 gate on the 053 branch, 2026-10-29).

**Not verified here** — the 390 px / 1366 px checks;
the browser walks (`docs/todo-later.md` *051*).

**Owner** — merge after 050 on your go (the gate is green); turn on *Services need a diagnosis* for your clinic in
*Organization* when the doctors are ready; the walks of `docs/todo-later.md` *051*.

### 050 reception-money — hand-off (2026-10-28, MVP v1.48 — merged 2026-10-29 on the owner's go)

The dentist's feedback of 2026-10-27 (brief `feedback-briefs-2026-10-28/g2-reception-money.md`), the owner's answers D1–D6 of
2026-10-28 (final). Spec / plan / research / tasks / amendment: `specs/050-reception-money/`. Stacked on 049 (and 045's money
helpers, 047's branch scope) — merge 046–049 first. The spec's rule 38 and §21 Billing #20–#26 became **§12 rule 37** and
**§21 Billing #17–#23** (048 added no §12 rule).

**Written by the agent** (tests first; none run yet — the gate is the owner's next step, see *Gate*)
- **§20** — new pair `income:read` (`true, true, 'own', false, false, true`; module `core.billing`, a records module); the
  Receptionist's Payments Read is `'own'`, so the role editor offers `own` on `payments:read`. `GET /billing/provider-income`,
  `GET /insurance-companies/:id/receivables` and `GET /insurer-payments` need Income Read (`POST /insurer-payments` stays
  Invoices Update).
- **Scope mapping (the fail-open)** — `billing.controller.ts`, `insurer-payment.controller.ts` and `payment.controller.ts`
  map the grant scope explicitly: only `all` reads everyone's; any other scope reads the caller's own (`'all' | 'self'`).
  Before, every scope but `summary` read as `all`, so a doctor's (a) Income Read would have opened every doctor's income;
  the cash summary and the payment list passed no scope at all.
- **Payments (a)** — `GET /payments` without `patient_id` / `invoice_id` adds `own_receiver` (ANDed with `received_by`, so
  naming a colleague gives `[]`); with either it is whole. The cash summary under (a) holds only the reader's rows and
  `by_receiver` = the reader. `fee_payments`, the invoice detail and receipts unchanged.
- **Collections** — `GET /billing/collections` (`date`, `branch_id`, `received_by`; 422 on a bad value): one person's payment
  and refund rows whose `created_at` falls in the clinic's local day (never the back-datable payment date), on invoices of
  the active branch (`branchInScope`, a branch outside the set → 404); (a) naming someone else → 403, full scope any member
  (unknown → 404); by method with a count, totals, `cash_to_hand_over`, `invoice_count`, each row's `recorded_time`,
  `payment_date` and `back_dated`; minor-unit maths (045); no audit entry, no report event.
- **Migration** `20261029110000_reception_money` — the index, the permission row and, per organisation under row-level
  security, the grants (system defaults; custom roles holding `invoices:read`: `all` → all, narrower → own; the system
  Receptionist's `payments:read` all → own only while still `all`). Rollback: `prisma/rollback/20261029110000_reception_money.sql`.
- **Client** — sidebar: the Receptionist sees *Invoices* and *My collections* (`narrowScope`), Owner / Admin / Accountant
  their five (*Payments* and *Cash summary* `fullScope`; *Receivables* and *Provider income* `income:read`); route guards
  follow (`/billing/receivables`, `/billing/income` → `income:read`; `/billing/payments`, `/billing/cash-summary` full scope).
  `pages/MyCollections.tsx` (day filter, totals, *Cash to hand over*, by method, payments and refunds with *Dated …*,
  *Print hand-over slip*), `reports/CollectionsSlipReport.tsx` (clinic header, cashier and employee number, branch, day,
  print time, totals, rows, *Handed over by* / *Received by* — name, signature, time). The cash summary's receiver names open
  their collections. `income:read` now decides *My income* (MyCard, Today at a glance, Revenue tab, Finance dashboard), the
  receivables links and the Invoices doctor filter. Help topic *Count your collections and print the hand-over slip*.
- **Release note** — *Review custom roles*: custom roles copied from the Receptionist keep Payments Read `all` until the Owner
  narrows them in *Roles*; custom roles that read invoices now read income at the matching scope.

**Gate** — the feature-log row (the combined 045–053 gate on the 053 branch, 2026-10-29).

**Not verified here** — the browser walks
(`docs/todo-later.md` *050*).

**Owner** — merge after 049 on your go (the gate is green); review custom roles after the upgrade; the walks of
`docs/todo-later.md` *050*.

### 049 setup-readiness — hand-off (2026-10-28, MVP v1.47 — merged 2026-10-29 on the owner's go)

The owner's request and decisions of 2026-10-28 (Lane 3: spec amendment, provisioning, the fee rule, a data step), D1 = A.
Spec / plan / tasks / amendment: `specs/049-setup-readiness/`. Stacked on 048 (and 045's money helpers) — merge 046–048 first.

**Written by the agent** (tests first; none run yet — the gate is the owner's next step, see *Gate*)
- **Not set ≠ 0** — `organizations.default_new_consultation_fee` / `default_follow_up_fee` are NULL until chosen (a new clinic
  starts with both NULL); `consultationFee` (server and client mirror, one fixture + 5 cases) answers `null` for a fee
  chosen nowhere. One `feeFor` helper replaces the five copies in `invoice.service.ts`.
- **Refusals** (`shared/errors.ts setupRequired`, 409, `{ code: 'setup_required', item, provider_id?, path }`, message naming
  the doctor; `setup.action_refused` logged with the step and route only): check-in and the walk-in check-in (before the
  appointment is made — new seam `assertWalkInFeeSet`) while the clinic collects first or the arrival is early; a doctor's
  walk-in visit; the check-in invoice (a chosen 0 keeps 422 `invoice.no_consultation_fee`); issuing any invoice before
  `billing_confirmed_at`, and a visit invoice whose consultation is undecided (*Refresh* adds it once the fee is chosen).
  Completion with an undecided fee stores no `free_follow_up` (the visit stays *Not invoiced*); `GET /encounters/:id/
  consultation` answers `fee_not_set`; the visit-category answer and the Today card carry `null`, the card a new
  `fee_missing`. Only with `core.billing`.
- **Billing settings** — the first save stamps `billing_confirmed_at` (in that save's audit entry); an empty default is never
  sent and a chosen one never cleared; invited providers are listed; *Not set* placeholders and row badges, "0 means free",
  the unconfirmed alert, `?provider=` focuses the row.
- **Finish setup** — `GET /onboarding` for every clinic: required provider / consultation fees / billing / hours (with
  `blocks` and the missing doctors and branches), then the recommended steps; `ready`; `hidden` only while ready. Clinic:
  the card (two lists, links, *I treat patients myself*, *Add a doctor*), `layout/SetupBanner` (not on the dashboard or a
  read-only clinic), `layout/SetupRefusal` (one toast, *Fix it* for Services Write, else "ask an owner or an admin"), the
  `setup:changed` signal after Billing settings, Users and Branch settings saves; *Fee not set* on the Today card / walk-in
  dialog / visit consultation row; Help topic *Finish setting up your clinic*.
- **Owner as provider** — sign-up *Do you also treat patients?* (no default, required on the page; `owner_is_provider` on
  the pending sign-up), the console's *The owner also treats patients* (`owner.is_provider`), `bootstrap
  --owner-is-provider` (its own creation path — bootstrap does not use `provisionTenant`).
- **Tests and fixtures** — the shared test clinic is set up (`setUpBilling()` in `seedOrgBranchAdmin`, `createClinic`,
  `seedTenant`, the isolation suite's `seedOrg`); `seedOrgBranchAdmin({ setup: false })` gives the product's unset clinic.
  The demo CLI confirms billing (fees 150 / 0) before any issue; `scripts/seed.ts` leaves the dev clinic unset. e2e step 3b.

**Gate** — the feature-log row (the combined 045–049 gate on the 049 branch, 2026-10-28).

**Not verified here** — the browser walks
(`docs/todo-later.md` *049*).

**Owner** — the walks of `docs/todo-later.md` *049*.

### 048 registration-polish — hand-off (2026-10-28, MVP v1.46 — merged 2026-10-29 on the owner's go)

The clinic's feedback of 2026-10-27 (brief `feedback-briefs-2026-10-28/g1-registration-labels.md`, points 1–3), the owner's
answers of 2026-10-28 (D1 = B, D2 = C, D3 = none, D4 = A). Spec / plan / research / tasks: `specs/048-registration-polish/`.
Stacked on 047 — merge 046 and 047 first.

**Written by an agent, then compiled and tested in the combined 045–049 gate** (tests first)
- **Gender figure** — the kit exports `PersonFigure` (the two figures `Avatar` already drew); `components/patients/gender.tsx`
  `genderOptions(t)` puts it before *Male* / *Female* on the registration and edit form and the booking dialog's quick
  registration (the radio names stay "Male" / «ذكر»). `ImageAvatar` now keeps `gender`, so a male or female patient without
  a photo (or while it loads, or when it cannot be read) shows the figure on the hub header (full and condensed), the
  header search, the dashboard search and the pre-visit card; the form's photo box follows the gender as it is picked.
  Initials stay for `other`, no gender, and staff. Gallery: *PersonFigure* section and gender avatars.
- **Date of birth** — `max` = today on both birth-date fields (the browser calendar stays); a later date typed by hand is
  refused under the field (`add_patient.dob_future`) before any request. Server: `checkDateOfBirth(value, field, required,
  today)` compares the calendar day with the organisation's today (`organizationToday(org, now)`, its `timezone`); create and
  update assert it (`validation.future_date`, 400 on the field), the validator keeps only a coarse UTC-tomorrow bound, and an
  import preview works out the clinic's today once for the date of birth and the registration date. Today's date is now
  accepted at 00:30 in Riyadh (it was refused until 03:00). No lower limit.
- **Arabic names** — 13 client values and the top-bar title («قائمة انتظار اليوم») move from «غرفة الانتظار» to «قائمة
  الانتظار» («قبل الدخول إلى قائمة الانتظار» for the check-in payment); 6 server queue messages likewise; the 5 server
  waitlist messages now say «قائمة انتظار الحجز». English unchanged. User stories EN / AR and the Help topic updated.
- **Quick registration** — Gender carries the required mark and a second click keeps the choice.

**Gate** — the feature-log row (the combined 045–049 gate).

**Not verified here** — the Arabic browser walk (`docs/todo-later.md` *048*).

**Owner** — merge after 047, on your go; the Arabic walk.

### 047 branch-access — hand-off (2026-10-27, MVP v1.45 — merged 2026-10-29 on the owner's go)

Wave 2 TEN-02 of `docs/audits/2026-10-25-production-readiness/`, the owner's answers of 2026-10-27 (*limit to own branches*;
*several branches, a switcher*; *shared patients, Owner / Admin / Accountant see all*; *inside a patient's file, everything*).
Spec / research / tasks: `specs/047-branch-access/`. Stacked on 046 — merge 046 first.

**Built and verified by the agent** (`tests/branches/access.test.ts` — a two-branch matrix — and the migration replay)
- **Assigned branches** — `user_branches` (at least one; `users.branch_id` stays the default and is always one of them), read
  per request, never from the token: a change by an admin applies at the next request. Admin → Users → *Details* has
  *Branches* and *Default branch* in a clinic with more than one branch; `PUT /users/:id { branch_ids, branch_id }`;
  moving the default alone moves the member.
- **Active branch** — a header switcher for someone with more than one branch (remembered in that browser), sent as
  `X-Branch-Id`; the API falls back to the default when the member no longer works there. The page in view reloads for it.
- **Work lists and actions** — the calendar, slots, the Today board, calls, the waitlist, visit and plan lists, follow-ups,
  invoices, payments, visits to invoice, reports and the message log stop at the member's branches; another branch named
  in the address is a 404 (as another clinic's); an action on another branch's appointment, visit, invoice, payment or
  waitlist entry is a 404 ("not one of yours"); `GET /branches` lists only theirs, so every branch picker follows.
- **The patient file stays clinic-wide** — the patient list and search have no branch filter now; the hub's appointments,
  visits, plans, invoices and payments show every branch; any single record opens by its id.
- **`branches:access_all`** — Owner, Admin and Accountant by default (editable per role): every branch, the switcher lists
  all of them. The daily failed-messages summary goes to the members of the branch.

**Gate** — the feature-log row.

**Not verified here** — a browser walk with two branches (the owner's, `docs/todo-later.md` *047*); the e2e run.

**Owner** — merge after 046, on your go; the walk.

### 046 reception-visit-decisions — hand-off (2026-10-27, MVP v1.44 — merged 2026-10-29 on the owner's go)

Wave 2 of `docs/audits/2026-10-25-production-readiness/`, the four items that needed the owner first (answered 2026-10-27 in two
rounds of questions): CLN-03, CLN-12, CLN-14 here; TEN-02 (branch access) follows as 047. Spec / plan / tasks:
`specs/046-reception-visit-decisions/`.

**Built and verified by the agent** (each decision has a server test that fails on `master` and passes here)
- **Early arrival (CLN-03 / W-05)** — *Check in* on another day than booked warns first (`409 appointment.not_today` without
  the confirmation); confirmed, the appointment moves to today (the current minute, its length, room and ticket cleared,
  `early_from_date` kept — the old slot is free), the doctor is told, a clash today is only a warning. It is paid before the
  visit even where the clinic does not collect first; *Let in without payment* is refused for it; the visit cannot start
  while it waits.
- **No-show** — before its time it asks first (`409 appointment.no_show_early`); *Undo no-show* puts it back to Scheduled at
  its own time and lowers the patient's count (never below 0); a re-book in place lowers it too. A move to another day
  clears the ticket (it used to keep it, which could clash with the new day's numbers).
- **Reopened visit (CLN-12)** — reopening a completed visit leaves its appointment Completed (the board and reports unchanged);
  the visit page, the visit lists and the patient timeline mark it *Edited after completion* (who, when).
- **Reschedule day (CLN-14)** — the day view's doctor column offers *Reschedule day* (full scope): tick the doctor's open
  appointments, move them to another doctor and / or day at the same times, or cancel them with a reason; *Check* shows which
  fit and why the others do not; each patient can be told (the confirmation template with the new time, or the desk's text
  for a cancel); each doctor gets one notice for the run; every move is audited.

- **An independent review** of the branch found thirteen issues, fixed with tests: the demo-clinic and showcase commands
  (their made-up history checks in on a later day — they keep their day now); tests and the browser journey that checked in
  a later booking; an early arrival's booked day never cleared (a later normal check-in was still forced to pay); the bulk
  dialog showing raw keys and losing its results when the calendar reloaded; a failed message aborting a bulk run after
  its moves; the clash warning of an early check-in never shown; a reopened visit that is cancelled left its appointment
  Completed with no visit (back to Checked-in now); a patient left at the desk overnight (moved to today on a confirmed
  check-in, never let in on the old date); *Undo no-show* of a replaced no-show (refused) or a taken time (warning), and
  the arrival it kept; a date move of an arrived appointment left without a ticket; the browser's clock asking differently
  from the server's (the server's refusal now opens the same confirmation).

**Gate** — the feature-log row. The browser journeys (e2e) were updated for the confirmation but not re-run here.

**Not verified here** — a browser walk of the four flows (the owner's, `docs/todo-later.md` *046*); the e2e run.

**Owner** — merged 2026-10-29; the walk; sign C-7.

### 045 three-decimal-currencies — hand-off (2026-10-27, MVP v1.43 — merged 2026-10-28 on the owner's go)

Audit FIN-04 (`docs/audits/2026-10-25-production-readiness/`), the owner's decision of 2026-10-26: full support, not a sign-up
restriction. Built in its own worktree while 044's gate ran. Spec / plan / tasks: `specs/045-three-decimal-currencies/`.

**Built and verified by the agent** (the new tests fail on `master` and pass here)
- **Stored** — the 42 clinic money columns are `numeric(13,3)` (prices, provider and default fees, procedures, plans, invoices
  and their lines, payments, credit notes, insurer payments and allocations); a guard test lists every other numeric column
  (percentages, measurements, platform SAR money) so a new two-decimal money column fails.
- **Computed** — the billing rules work in the currency's own minor units: a KWD invoice of 12.345 with a 20 % co-pay and 5 % VAT
  splits 2.469 / 9.876, taxes 0.123 / 0.494, totals 12.962; a 1.125 payment, a 0.005 refund and a 1.155 credit note leave the
  balance exact to the fils. The SAR results are those of before (the 022 parity fixture is unchanged).
- **Validated and answered** — a clinic amount takes at most its currency's digits (a fourth decimal for KWD, a third for SAR is
  refused with the field named — 422 on the billing routes); answers carry the digits ("12.345", "12.50"). The digits are read
  once per request from the organisation's currency (cached five minutes) and follow a currency change at once — the change's
  own answer already shows the new digits (found while testing the cache: it showed two).
- **Shown** — the clinic app's money inputs step by 0.001 or 0.01, `formatMoney`, the PDFs, reports and their CSV files,
  segment filters (*Outstanding balance* > 0.005) and message placeholders use the currency's digits.
- **An independent review** of the branch found seven issues, fixed with tests: the credit-note PDF rounded its VAT to two
  decimals; a clinic made by `bootstrap` cached "no currency" for five minutes (two decimals for a KWD clinic's first
  set-up); a percentage discount took three decimals that billing then rounded (percentages keep two); a fee saved with a
  currency change was checked in the old currency's digits, and cached report answers outlived the change (a change now
  drops the clinic's cached answers); "12.500" typed as a procedure price was refused for a SAR clinic (sent as 12.5 now);
  a console request read the clinic's currency before the operator was signed in; a currency with fewer than two digits
  (JPY) would have lost decimals already stored (two at least now).

**Gate** — the feature-log row (full local gate, 2026-10-27). The browser journeys (e2e) were not re-run for 045: the
SAR money paths are covered unchanged by the billing, report and client suites, and a KWD clinic is the owner's walk.

**Not verified here** — a browser walk of a KWD clinic (the owner's, `docs/todo-later.md` *045*); an accountant's view of
half-up rounding per share at 0.001; cash rounding (5-fils coins) is out of scope.

**Known limits** — a currency change (only before the first issued invoice) keeps prices already typed: fils typed before
switching from KWD to SAR stay stored with three decimals until re-entered (re-pricing is needed anyway — a different
currency); other signed-in screens pick up the new digits on their next load.

**Owner** — merged 2026-10-28; the walk and the F-6 signature (`docs/todo-later.md` *045 three-decimal currencies*).

### 044 launch-blockers — hand-off (2026-10-27, MVP v1.42 — merged on the owner's go)

Wave 1 of `docs/audits/2026-10-25-production-readiness/` (engineering part), branch `044-launch-blockers`. Spec / plan / tasks:
`specs/044-launch-blockers/`. FIN-04 (three-decimal currencies, the owner's choice of full support) follows as feature 045.

**Built and verified by the agent** (each finding has a test that fails on `master` and passes here)
- **Hall TV (TEN-01)** — Branch settings → *Calling patients* → *Hall screens*: a TV gets its own link (shown once, at most five
  live per branch); the link opens only the branch's calls of the day, never refreshes into a session and stops when the screen
  is removed (`waiting_displays`, forced RLS, `Authorization: Display <key>`). No staff account needs to stay signed in on a TV.
- **WhatsApp webhooks (MSG-01/02/06)** — a number connected by support needs its Meta app secret; the console shows its webhook
  address and verify token after saving (and from *Webhook*, with a fresh code); *Verify* says when a number saved before 044
  lacks the secret. The shared route works for Embedded Signup numbers whenever `META_APP_SECRET` is set (handshake
  `META_WEBHOOK_VERIFY_TOKEN`; the four `META_*` are set together or the API refuses to start). A post to a number's own route
  acts on that clinic only; a bad signature there is recorded in the console's webhook errors.
- **Double charges (FIN-01/02)** — the invoice records the payment that paid it; an issued invoice is paid in the same
  transaction as its payment. A payment the gateway confirmed but that never paid its invoice is applied by the redelivered
  callback, the next charge, *Pay now* or a new checkout (409 *already received*) and by the billing run's new first step — or
  refunded once. An upgrade charge without an answer answers 409 *not confirmed yet*, stays pending and is resumed under the same
  key by the next click or the billing run; a late success applies the upgrade once (compare-and-set). An independent
  review of this change found five edge paths, all fixed with tests (4a12296): a payer refunded when an older release
  had paid the invoice without naming it (during a deploy or rollback), a new checkout starting on the wrong plan, an old
  upgrade callback undoing a later plan change, a resume with a newly saved card, and paid invoices whose subscription
  update a stop cut off. Left open: a checkout payment the gateway took but never confirmed (needs the real gateway driver).
- **E-invoicing sandbox (FIN-03)** — production refuses the sandbox provider unless `ALLOW_SANDBOX_EINVOICING=true`, and a real
  provider with placeholder seller data; documents record their provider; sandbox PDFs read *Test document — not a tax invoice*.
- **Operations (OPS-01, REL-01)** — Grafana rules `obs-tls-failing`, `obs-queue-backlog`, an optional paging webhook
  (`GRAFANA_ALERT_WEBHOOK_URL`); the CI workflow hardened (read-only token, pinned actions, the missing suites, the backup image and
  the local rehearsal) — still switched off by the owner's decision.
- **Browser journeys (TST-01)** — the suite had not run since 2026-10-20 and could not: since 031 the public site's default address
  made Caddy redirect plain-HTTP `localhost`, so the e2e stack never became ready. Fixed in `compose.e2e.yaml`; the critical path
  now really checks the 24-hour reminder (a booking under 24 hours ahead never gets one — the step had passed on the
  confirmation alone), the notes, the plan, the reminder, the dashboard figures and the audit trail; new journeys for the front
  desk (paid check-in, walk-in, let in unpaid, call, hall TV by link and its removal) and accounts (wrong code, recovery code
  once, clinic chooser and switch); the 027–028 console, entitlement and support-session specs repaired and green.
  **The first full run found three real bugs, fixed with tests:** the web image built the operator console against the clinic
  API (`VITE_API_URL=/api/v1` for every app), so **no operator could sign in to a built console** — 043's candidate images have it
  too; the visit header's *Attach document* opened nothing while another section was shown; the patient search never found a full
  name ("Lina Saleh") — now matched word by word (§7 rule 14).

**Gate** — the feature-log row (full local gate, 2026-10-27); e2e evidence in `specs/044-launch-blockers/evidence/e2e-run.txt`.

**Not verified here** — a staging deploy and a staging e2e run, a real Meta app (webhook handshake, STOP from a phone), a real
payment gateway (FIN-01/02 are proven against the sandbox's forced interleavings), alert delivery (drill K2), the hall TV on a real
TV.

**Small things seen, left for later** — `platform-bootstrap` accepts an e-mail the console's sign-in refuses (e.g. `x@y.e2e`); a
transition answer can reopen the appointment dialog when it is closed before the answer arrives.

**Owner** — merged on your go (2026-10-27); your follow-ups are in `docs/todo-later.md` *044 launch blockers follow-ups* (hall-screen links on the
TV, app secret + webhook per hand-connected number, the `META_*` set, `ALLOW_SANDBOX_EINVOICING` while the provider is the sandbox,
optional paging webhook) — and **rebuild the web image** before any deploy (the console fix is in it).

### 043 pilot-blockers — hand-off (2026-10-26, MVP v1.41 — merged f59e103)

Wave 0 of `docs/audits/2026-10-25-production-readiness/` (plan `15-next-session-plan.md`), engineering part, on branch
`043-pilot-blockers`. Spec / plan / tasks / quickstart: `specs/043-pilot-blockers/`.

**Built and verified by the agent**
- **Backups (BKP-01, BKP-04, BKP-02)** — `deploy/backup/Dockerfile.dockerignore` (allow-list) lets the backup image build;
  `deploy.sh` builds it before migrating and refuses to replace the API without a running backup service; `backup.sh` dumps and
  counts in one exported snapshot; `restore.sh` restores only into an empty database as its owner (never over the live one),
  without the dump's role names, then `db-roles`, `rls-check` as `clinic_app`, `verify-restore` as `clinic_bypass` with the
  documents copied back. **Found here:** `deploy/env.production.example` writes Prisma's `?schema=public` into every database URL
  and libpq refuses it — every hourly backup would have failed on a real server; both scripts now drop it.
  `bash deploy/backup/rehearse-local.sh` rehearses all of it on disposable containers with the production URL shape and rows
  written during the backup: **passed**; `master`'s scripts fail it (logs in `specs/043-pilot-blockers/evidence/`).
- **Dependencies (SEC-01, SEC-11)** — `npm audit --omit=dev` in `server/`: 0 high, 0 critical.
- **Tooth notation (CLN-02, CLN-06)** — the plan's items, the visit's open plan items and procedures, the procedure dialog's plan
  list, the hub's open findings, invoice lines, the perio assessment line and the printed perio readings are in the reader's
  notation; the invoice line takes the tooth in it; the chart and perio PDFs say *Tooth numbering: …* — Palmer prints as FDI
  (the report font has no Palmer brackets). A client architecture test refuses a raw stored tooth number.
- **Medical notes (CLN-01, MVP v1.41 §7 rule 7)** — a chip in the hub header (full text on click), a line in *Overview →
  Alerts*, a badge in every pinned patient strip; edited in the patient form.
- **Alerting minimum (OPS-01 code part)** — production refuses to start without `BACKUP_HEARTBEAT_URL`; Grafana rules
  `obs-backup-failed`, `obs-backup-missing`, `obs-disk-low`, `obs-not-ready` (+ `disk_free_pct` on the heartbeat, a
  `health.not_ready` event) with runbook sections.
- **Runbooks (DOC-01)** — the ten P1 defects fixed in `deployment.md`, `identity.md` (+ `identity-check` now reads through the
  bypass role), `incident-response.md`, `release-rollback.md`, `go-live-checklist.md`, `owner-actions.md`; `backup-restore.md`
  rewritten for the new restore and drill K1.

**Gate** — see the feature-log row and `specs/043-pilot-blockers/quickstart.md`.

**Not verified here** — Playwright e2e (no staging), drill K1 (real remote + key holder), drill K2 (alert delivery), a real
server deploy with `deploy.sh`, the PDFs opened by eye in Palmer mode, a browser walk of the notation and medical-notes screens.

**Owner** — merged on the owner's go (2026-10-26); the Wave 0 owner items are in `docs/todo-later.md` *043 pilot blockers follow-ups*
(legal L-1/L-2/L-4, keys S-1/S-2, backup bucket S-3/S-4, monitors S-6, SMTP, drills K1/K2, clinician sign-offs C-1/C-2,
pilot limits, a staging e2e run).

## Release record (REL-01 — while CI is switched off)

One row per production deploy: the commit, the images built on the server from it, the gate log kept for that commit.

| Date | Commit | Images (IMAGE ID) | Gate | Deployed by | Notes |
|---|---|---|---|---|---|
| 2026-10-27 | `044-launch-blockers` (candidate, not deployed) | e2e images built from the branch for the browser run (api / web `:e2e`), not the release — rebuild on the server from the merged commit | full local gate green (feature-log row), e2e 10 / 10 | — | **rebuild the web image**: 043's candidate web image built the operator console against the clinic API (no operator could sign in) — fixed in 044 (0e66baf) |
| 2026-10-26 | `043-pilot-blockers` @ `67e219b` (candidate, not deployed) | local candidates — api `sha256:1ff7ce7d5d44`, backup `sha256:9199646bb870`, web `sha256:123e787b72a4` | full local gate green (`specs/043-pilot-blockers/quickstart.md`), `npm audit --omit=dev` 0 high, rehearsal passed | — | rebuild on the server after the merge with its `PUBLIC_*` values; one Playwright run on staging still owed (TST-01) |
| 2026-11-03 | feature 063 clinic e-invoicing (ZATCA Phase 1+2) - spec, plan and tasks approved by the planner; implementation in progress on branch `063-clinic-einvoicing` | not yet | no gate yet; MVP spec amended to v1.63 first; insurer share, certificate rule and the real simulation walk wait for the owner |
| 2026-11-04 | feature 063 gate green on branch `063-clinic-einvoicing` (server one Jest file per process, client 4 shards, build:check, typechecks) - **063 merged; the insurer split and the emergency switch wait for owner Q1 / Q4** (partial merge: e-invoicing stays off per clinic until onboarded; `PUT /switch` and `PUT /emergency` are complete - the Owner's page has both controls - and the split cannot be saved) | after the planner's check | open (hardening branch `bugfix/063-hardening`): Annex 2 print gaps, Phase 1 QR, needs-attention list, review items a-h; owner: real simulation walk |

### 039 payment-before-waiting-room — hand-off (2026-10-23, MVP v1.35)

**What is built**: the owner's missing story — the patient pays before they are recorded in the waiting room. A new
appointment status **Awaiting payment**: when the clinic requires it (*Billing settings → Payment before the waiting
room*, **on by default for every clinic**) and the visit's consultation fee is above 0, *Check in* puts a patient of today
under **At the desk — awaiting payment** on the Today board instead of *Waiting*. The card offers *Take payment* (the
037 check-in invoice, prepared when missing, in the payment dialog), *Let in without payment* (a required reason, 3–300
characters, kept on the appointment and in the audit log) and *No-show*. Paying the patient's whole share (or any payment,
when the owner chose *Any payment*) — or issuing a check-in invoice with nothing for the patient to pay — moves the
appointment to *Checked-in* by itself, audited with the invoice number. *Check in and pay* and the walk-in dialog end in
the payment dialog (the walk-in's *Take the consultation fee now* is locked while payment comes first). A visit cannot
start from *Awaiting payment*. The status is named and counted everywhere (calendar, appointment dialog, hub, reports and
CSV, dashboard statistics, *Today at a glance*).

**Verified by the agent**: tests written first (red: server compile, client 27); the feature-log row above and
`specs/039-payment-before-waiting-room/quickstart.md` *Gate results*. No live browser walk (the other session's walk was
using the development servers).

**Found while building 039, fixed before the merge** (04f8a1a): `server/tests/cli/demo-clinic` and `demo-showcase` failed
because `src/cli/demo-clinic.ts` paid `Math.round(balance)` of a balance ending in .50 once the demo got a 150 consultation
fee (73cafc1); it now pays the balance itself (`Math.floor` for the part payment). Migration `20261023140000_checkin_payment`
was renamed `20261023150000_checkin_payment` at the merge so it no longer shares a timestamp with 040's text suggestions.

**Owner must still** (`docs/todo-later.md` → *039*): confirm the default ON (existing clinics included) and the default
amount, walk it per the quickstart, and tell the desk how to let a patient in.

### 040 text-suggestions — hand-off (2026-10-23, MVP v1.36)

**What is built** (owner request 2026-10-23, MVP v1.36 §3 *Text Suggestions Amendment* S1–S10): every long free-text
field of the clinic app has a **Suggestions** button on its label row (`components/text-suggestions/SuggestedTextarea`,
the kit Textarea with a new optional label-row `labelAction`). It opens a dialog (in a portal, so a field inside another
dialog's form is never submitted by it) with a search box and the suggestions for that kind of field — the clinic's,
then the user's own, each in the reader's language first. One click inserts: an empty field takes the text, a cursor
the user placed inside the text takes it there, otherwise it goes on a new line; several in a row; never past the
field's maximum length; *Done* closes. *Save current text as my suggestion* keeps the field's text as a personal
suggestion (title = first line, language guessed), which the user edits or deletes from the dialog; nobody else sees
it. Owners and Admins keep the clinic-wide list on **Administration → Text suggestions** (`/admin/text-suggestions`):
kind of field and language, add / edit / move up / move down / switch off / delete. Fourteen kinds of field (plan.md
maps ~40 fields; `billing_notes` added, no `patient_notes` — no such field exists); a bilingual starter set (100 sentence
pairs) is inserted once per clinic on every creation path and at boot. Server: table `text_suggestions` under forced
row-level security (migration `20261023140000_text_suggestions` with the grants data step), resource `text_suggestions`
read (all six roles) / write (Owner, Admin) in the essential `core.encounters`, module `text-suggestion`, audited writes,
exported and deleted with the clinic.

**Verified by the agent**: see the row in the feature log (§6). Tests were written first (server and client red at
compile). Not done: a live browser walk (a walk of the main tree was running; the quickstart scenarios are written for
the owner), Playwright e2e.

**Owner must still** (`docs/todo-later.md` → *040 text suggestions follow-ups*): read the starter wording in both
languages, say whether any skipped field should get the button, and walk quickstart scenarios 1–6.

### Reception notes + 037 reception-decisions — hand-off (2026-10-23, MVP v1.33)

**What is built**: the tester's reception and doctor notes (`docs/feedback/2026-10-22-reception-notes.md`, each note with
its status and commit) in two steps. **`bugfix/reception-notes`**: walk-in check-in waits for a doctor when there are
several; the waiting room can show another day for looking up only (no *Start visit* from it); compact cards so the
waiting room fits a 1366×768 screen; *Take payment* on a finished visit's draft (review, issue and pay in two clicks);
a plan invoice names the plan's doctor, a hand-made invoice names nobody; several visit services cancelled at once; the
workspace tabs wrap instead of scrolling sideways. **037** (the owner's D1–D6): the consultation is paid at check-in on
a **check-in invoice** of the appointment (*Check in and pay* on the Today card, *Walk-in* in the waiting-room header
with *Take the consultation fee now*, *Register and check in* beside *Register and book*, a payment chip *Paid / Part
paid / To pay / Draft* on the card for every Invoices Read holder) and the visit's completion leaves the consultation
out; the `invoices:discount` grant (Owner, Admin, Accountant; a clinic may give it to Reception under *Roles*) with an
optional maximum discount in the billing settings that binds everyone except those who set it; an ID type (national ID,
iqama, passport, border number), required with the ID number before an insurance coverage is recorded (the coverage
dialog asks for both); doctors see their own visits', plans' and check-in invoices (summary scope); income and reports
attribute an invoice to the visit's, else the plan's, else the appointment's doctor; the visit page shows two earlier
visits with *Show more*. A patient coming back the next day is booked as a follow-up through the day picker (stories).

**Verified by the agent**: see the row in the feature log (§6). Tests were written first (client red run 19 failing as
expected; the server red run was skipped — the files were run green one by one after the build). Master (035) was
merged into the branch before the gate; the test database was recreated so the migrations apply in timestamp order
(035's `20261022100000` before 037's `20261023100000`). No live browser walk of 037 (T044) — the owner's walk with the
tester replaces it.

**Owner must still** (`docs/todo-later.md` → *037 front desk follow-ups*): walk the front desk with the tester (N20),
decide which roles get *Invoices — Discount* and whether to set a maximum, and confirm the D1 buttons on a real screen.

### 038 dermatology-module — hand-off (2026-10-23)

**What is built** (MVP v1.34 §27 *Specialty Modules — Dermatology*, DM1–DM11): the **second specialty**, shipped as
**beta**. The choice is provisional — dermatology was ranked first by fit with the core because no pilot demand exists
yet (PRODUCT_VISION §7.3). A clinic the platform owner gives the specialty (console → clinic → **Specialties**) gets the
dermatology catalogue (~80 entries) and 16 starter services once, and its staff get a **Skin** tab in the patient hub and
a **Skin** step in the visit: a front/back body map with the BAD body sites (never mirrored in Arabic), numbered lesions
(type, size, colour, border, distribution, status), dated observations whose ABCDE answers flag warning signs (or the
doctor's own *clinical concern*), photographs stored as patient documents behind a three-choice photo consent (record /
teaching / publication, verbal consent recorded with the uploader's name) and compared side by side, biopsies that stay
on **Follow-ups** until the result is recorded and the patient told (overdue in the bell after 14 days), laser /
cryotherapy / injection settings on visit procedures, courses on treatment plans, and two bilingual prints (lesion
summary, consent form). Dental clinics see nothing new; removing the specialty keeps every record readable and refuses
writes. The registry entry is *beta*: the site shows early access and sign-up does not offer it. A new seam,
`shared/specialty-seeders.ts`, lets any later specialty seed its starter content the same way.

**Verified by the agent**: see the 038 row of the feature log (§6) and `specs/038-dermatology-module/quickstart.md`. The
walk found two defects, both fixed: a dental clinic's doctors hold `derm_chart:read` (a records module of a missing
specialty reads as read-only), so the Skin tab and step would have appeared everywhere — they now need the module (or the
patient's existing skin records); and the hub's skin chip kept an old count after a change.

**Owner must still** (all listed in `docs/todo-later.md` → *038*): confirm or replace the specialty choice after the
pilot, have the catalogue and services reviewed clinically, word the coverage and the public page, decide plan
packaging (D4), walk it with one or two design-partner clinics and then move it to *available*, and walk the Skin tab in
a browser in both languages.

**Backlog**: 038 was the last queued feature; 037 (reception decisions, another session) merged after it the same day.

### 035 identity-memberships — hand-off (2026-10-23)

**What is built** (MVP v1.31 §6 Identity entity, rules 28–33): a person now signs in once — one e-mail, one password, one
second factor, one lock-out — and may work in several clinics, each through its own membership (roles, branch, status,
preferences, plan seat, sessions and audit trail stay per clinic). After the password (and code) the session opens the
only clinic, else the clinic of the address in use (034), else the only one that can be opened, else the last one used,
else a **clinic chooser** (single use, 5 minutes). *Switch clinic* in the account menu opens a fresh session for the other
clinic and ends the current one in that browser; no session ever spans two clinics. Changing or resetting the password
ends every clinic's sessions. Inviting an e-mail that already has an account adds a pending membership the person accepts
by signing in with the password they already have; creating staff with a known e-mail is refused in favour of an
invitation; a clinic cannot change the e-mail or password of someone who also works elsewhere (the person changes their
own sign-in e-mail in *My profile*). A second factor shared by several clinics is reset only from the console's *Staff
search*, which now groups memberships by person. Deleting a clinic (034) anonymises the person only when no other clinic
is left. The migration copies every staff row into a person with the same id (second-factor secrets stay valid) and keeps
the old sign-in columns unread for a later clean-up. Runbook: `docs/operations/identity.md`.

**Verified by the agent**: see the 035 row of the feature log (§6) and `specs/035-identity-memberships/quickstart.md`.
Master (with the 034 review) was merged into the branch before the gate; two of the review's new tests were taught the
035 routes and audit family. The walk now runs the API as `clinic_app` / `clinic_bypass`, as in production — run as the
database owner it showed that inviting someone from another clinic depended on row-level security alone
(`userRepository.findByEmail` had no clinic filter); the look-up now names the clinic.

**Owner must still** (all listed in `docs/todo-later.md` → *035*): review the auto-answered clarifications (who may belong
to several clinics, sign-in e-mail changes, shared factor reset by platform support only, a second clinic for a signed-in
person), plan the clean-up migration after the pilot, run `identity-check` before and after the deploy, and walk two
clinics with one doctor in a browser in both languages.

**Numbering**: 036 is the public site's body figure (`036-landing-body-figure`, MVP v1.32 §26 G33–G34) and 037 the
reception decisions (`037-reception-decisions`, MVP v1.33), both built by another session; the second specialty moves to
**038**.

### 036 landing-body-figure — hand-off (2026-10-22, MVP v1.32 §26 G33–G34)

- **Built** (`landing/` only, no server or data change): the explorer's body is layered original SVG — the refined
  outline (skin), a generated skeleton, and the organs as the body regions (brain → `brain`, heart → `chest`, lungs →
  `lungs`, liver/stomach/intestines → `abdomen`, kidneys → `kidneys`, bladder → `pelvis`, shoulders/elbows/knees →
  `joints`); an organ without specialties is drawn but quiet; small organs and the head carry hit targets ≥ their 033
  shapes. *Skin / Skeleton / Organs* is the kit's `SegmentedControl` at body depth (organs first, kept across the zoom,
  no site event). Heartbeat 1 s × 5 and one 4 s breath when the body appears, again while pointed at; nothing moves
  under reduced motion (`scene.css`). New stage tokens `--color-scene-bone` / `--color-scene-organ`. Also: the label
  card of a button that vanished with the zoom no longer lingers.
- **Verified by the agent**: tests written first and run red (24 new cases failing, the 9 tests from 033 green), then green — landing
  13 files / 91 tests; lint, typecheck, build clean; `check-budget` home JS 83.9 KB (limit 90, was 83.3), explorer
  chunk 8.1 KB (new limit 15, was 6.2); Lighthouse mobile on `astro preview` — Arabic 97 / 100 / 96 / 100, English
  99 / 100 / 96 / 100 (best practices 96 only because the local API was off: connection-refused console errors); live
  look in the local browser — the three layers, hover/click on the heart (*Cardiology · Not yet*), head zoom, mouth
  arch, zoom out keeps the layer, Arabic (options right to left, figure not mirrored), 390 px frame (one line, no
  sideways scroll, kidney targets 16 × 26 px).
- **Owner**: sign off the look (`docs/todo-later.md` *036 look sign-off*); reduced motion is covered by the CSS test,
  not by a live check with the OS setting.

### 034 review and second walk — hand-off (2026-10-22, `bugfix/review-034-walk`)

**What changed**: 034 was reviewed like the project audit and walked live; 36 defects fixed, each with a test that fails
on the old code — two **P1s** in deleting a clinic (any real clinic's deletion failed after its files were gone; a
clinic reactivated during a stuck run could still be deleted, and a cancel could lose a race with the run), a P2 that
left clinics created before the API's first start with near-empty roles, CSV exports broken at every 1,000 rows,
reserved and former address names taken at sign-up, confirmations before permanent address / domain / request changes,
catch-up reminders, a run lock, the clinic's own calendar day for data requests, and smaller items. Full list, the
walked journeys and the proposals: `docs/audits/2026-10-19-project-audit.md` section M; owner items in
`docs/todo-later.md` (*034 review proposals*).

**For you to know**: a cancelled clinic whose deletion is running refuses writes (409 *being deleted*) and cannot be
reactivated until the run ends; console *Export for the Owners* now asks for a reason (3–300 characters); deletion
reasons are limited to 300 characters (as the column); the development quick sign-in works again with row-level
security on. Not walked: two-step sign-in set-up, administrators and passkeys, real subdomains and the cross-address
hand-over, custom-domain verification against real DNS.

### 034 tenant-lifecycle-domains — hand-off (2026-10-22, merged after the project audit)

**What is built** (MVP v1.30 §25 part 4 rules L1–L20, §6 rule 27, §5): an Owner exports everything the clinic stores
(*Administration → Clinic data*: one archive with every table as JSON and CSV plus every stored file and a manifest,
prepared in the background, downloaded once through a 5-minute link, available 24 hours, removed after 7 days); a
platform owner can ask for one for a clinic's Owners from the console. A **cancelled** clinic can be deleted: the platform
owner schedules it after the retention period (placeholder 90 days, D10) with a reason and a fresh code, an Owner must
confirm it by typing the address name with a copy of the records in hand, Owners are reminded 30/7/1 days before,
reactivation cancels it, and the daily job removes files and every content table in a fixed order with checkpoints
(resumable), anonymises the staff, and leaves a tombstone organisation with status **deleted** (no sign-in, no request,
no job) while the audit history and the platform's records stay. Patients' PDPL requests are kept in *Administration →
Data requests* (due 30 days, one 30-day extension, refusal with a reason, erasure retention note, reminders and overdue
flags; nothing is erased by recording). Every clinic has an **address name** (*Address and domains*; changed once a day,
former names redirect and stay reserved); with `TENANT_SUBDOMAINS` on, `<slug>.<APP_BASE_DOMAIN>` serves the clinic app
with its name and logo on the sign-in page; signing in on another clinic's address opens no session there — the user is
handed over to their own address (single-use 60-second code), and a refresh from a foreign address is refused. E-mail
links and allowed origins follow the clinic's address. Clinics whose plan has `org.custom_domains` (Enterprise
placeholder, D9) add their own domains, verified by a DNS TXT record and re-checked daily (three misses turn one off);
Caddy issues certificates on demand only for hosts the API approves (`/internal/tls-ask`). The console gets a *Data* tab
per clinic (exports without download, the deletion with its history, domains with *Disable*, data-request counts) and a
*Restore drills* card on *Health* (warning after 90 days without a passed drill). Runbook:
`docs/operations/tenant-lifecycle.md`.

**Verified by the agent**: see the 034 row of the feature log (§6) and `specs/034-tenant-lifecycle-domains/quickstart.md`.

**Owner must still** (all listed in `docs/todo-later.md` → *034*): decide the retention period (D10) and which plans get
custom domains (D9), have the PDPL wording read by a lawyer, turn clinic addresses on when ready (wildcard DNS, token),
run the first restore drill, and walk the screens in a browser in both languages.

### Project audit — hand-off (2026-10-20, `bugfix/project-audit`)

**What was done**: a whole-system audit after 032 (security, access control, data integrity and money, concurrency,
operations, journeys, UX) — one review per feature group, every claim re-read in the code; 52 findings in the
register, of which 9 P1, 35 P2 and 6 P3 are fixed, each with a test that fails on the old code. Report:
`docs/audits/2026-10-19-project-audit.md` (findings register, OWASP/API Top 10 table, role notes, performance
hypotheses with how to measure them, §21 edge cases × tests, roadmap, release readiness and limitations). Spec MVP
**v1.29** (§6 rule 26 Owner accounts and Owner-only grants and lower-case e-mail, §7 rule 8 + §20 note (a) clinical
continuity on the hub, App. B webhook limits). One migration: `20261020130000_platform_invoice_period_key`.

**Most serious, all fixed**: the clinic and platform audit trails and the support-session deny list could be skipped
by changing URL case; production backups could not run since 028 (row-level security stopped `pg_dump`); an Admin
could take over the Owner account; subscription billing could charge or refund twice and number one invoice twice.

**Behaviour changes to tell staff**: Admins can no longer change Owners (e-mail, password, status, second factor);
*Subscription* and *Support access* grants stay with the Owner role; doctors and assistants see the whole patient on
the hub (other providers' records listed, not opened); Accountants no longer see appointments on the hub; opening a
hub is audited; Owners/operators may see *A payment for this clinic is being processed — try again in a minute*;
console dates are day-first; the perio assessment may suggest nothing and name the missing input; a provider's day off
is no longer bookable; Users has *Deactivate* / *Reactivate*; booking asks for the service and length.

**Verified by the agent**: see the audit row of the feature log (§6) and the report's section L. Live walk
2026-10-20/21 of `docs/user-stories-and-workflows.md` (report section F): 22 findings, 17 fixed with tests (incl. W-09
P1: bootstrap/demo dental clinics had no Dentistry → read-only charts; W-21 the onboarding *Billing settings* item;
W-22 the dashboard's *Today at a glance* now full width). Codex's three follow-ups (toast, page language, outbound
guard) are merged into this branch.

**Existing clinics made by the bootstrap CLI before this merge** need Dentistry given once from the console
(*Clinic → Features*), or their dental and perio charts stay read-only (W-09).

**Owner must still** (all in `docs/todo-later.md` → *Project audit 2026-10-19*): decide AUD-10 (documents in backups —
per-file `age` recommended) and A8-2 (work added to a reopened visit after its invoice), confirm the pilot currencies
(three-decimal currencies are not supported), and run the Playwright end-to-end suite and the CI backup drill on a
machine with Docker memory to spare.

### 033 landing-experience — hand-off (2026-10-20)

**What is built** (MVP v1.28 §26 G27–G32, the owner's "Hi, Doc" Interactive Doctor Experience): the public site's
journey now runs on a dark stage. *Explore the body* shows a layered 2.5D figure beside the same regions as buttons;
pointing at a region shows a label card (its specialties with their status, "N workflows" for available ones — the
count of included coverage lines); choosing the head zooms in, the mouth turns into a dental arch with teeth / gums /
jaw; Escape or *Zoom out* steps back; the drawing stays left-to-right in Arabic. Choosing an available or partial
specialty builds its workspace: the dental arch (or a generic scene) shrinks and the cards assemble from the
specialty's included coverage only, *Skip* at any time, then "This is your clinic.", *Explore your workflow* (a card
opens the tour at its step), *Start free trial*, *Book a demo*; a partial specialty lists what is not included yet. A
not-yet specialty (twelve new ones are seeded — cardiology … general practice) gets the honest request screen. The
tour shows real screenshots of the fictional demo clinic (`demo-clinic --showcase`, captured and encoded as a release
step) in the page's language, desktop and phone, with the drawn screen as fallback. The journey reads the registry live
(a console change shows within a minute, no rebuild; the snapshot when the API is down); the console gets coverage-key
(*Shown as*) and body-map anchor selects, *View on site*, and the funnel's *Explored the body* / *Finished the demo
tour* steps. The site loads WOFF2 Cairo and the journey's scenes on demand (home JS 83 KB gzip). Runbook:
`docs/operations/public-site.md` (live registry, existing databases, tour screenshots, budgets).

**Verified by the agent**: see the 033 row of the feature log (§6) and `specs/033-landing-experience/quickstart.md`.

**Owner must still** (all listed in `docs/todo-later.md` → *033*): approve the art direction of the figure and the 28
screenshots, adjust the wording of the twelve not-yet specialties if wanted, decide on a 3D renderer later, and walk
the journey in a browser in both languages.

### 032 subscription-billing — hand-off (2026-10-19)

**What is built** (MVP v1.27 §25 part 3 rules B1–B20, §18): clinics pay for the platform. The Owner's *Subscription*
page (Administration menu, account menu, and *Choose a plan* / *Pay now* on the status bar) shows the plans with VAT,
sends a choice to the gateway's own page (sandbox driver with test cards — the real KSA gateway waits for D7), confirms
the payment on the way back from the gateway's signed callback (never from the browser), and then shows the status,
next charge, saved card (brand / last four / expiry only) and the tax invoices as a bilingual PDF with the ZATCA QR.
Plan changes: an upgrade applies at once with a prorated charge on the saved card (402 and nothing changed on a
decline); a downgrade or cycle change waits for the renewal (with a warning listing limits already exceeded) and can be
withdrawn; cancel at the period end and resume. The hourly billing run renews, retries failed card charges on days 1,
3 and 7 (a hard decline stops them), warns the day before and suspends the clinic read-only after 14 days (cause
`payment_failed`; an operator suspension is never lifted by a payment), issues bank-transfer invoices due in 14 days
and marks them overdue, reminds Owners of expiring cards (30 / 7 days) and resubmits pending e-invoices; every notice in
the bell and by e-mail, once. The console's *Commerce → Subscriptions / Invoices / Revenue* and the clinic's
*Subscription* tab: bank-transfer subscriptions, *Mark paid* with the transfer reference, retry, operator plan change,
void (refused once shared), resend, e-invoice retry, refunds with a step-up code and a credit note; revenue by month
(MRR, ARR, ARPA, flows, logo / revenue churn, trial conversion) next to what was invoiced, CSV. The operator's invoices
and credit notes are ZATCA Phase 2 documents (counter + previous hash under one lock, UUID, hash, TLV QR; standard =
cleared before sharing, simplified = reported) through a sandbox provider until onboarding. Runbook:
`docs/operations/billing.md`.

**Verified by the agent**: see the 032 row of the feature log (§6).

**Owner must still** (all listed in `docs/todo-later.md` → *032*): choose the gateway (D7), onboard with ZATCA, fill
the `SELLER_*` details, set real prices (D4), decide VAT for clinics outside KSA, confirm the dunning schedule, and walk
the Owner's and the console's screens in a browser in both languages.

### 031 public-site-onboarding — hand-off (2026-10-19)

**What is built** (MVP v1.26 §26 G14–G26, §6 rule 25): the public site `landing/` (Astro static build, Arabic at `/`,
English at `/en/`) — the specialty journey (intro → choose → body explorer or list → status screen → tour), honest
status chips, request and demo forms, specialty pages, classic page, pricing (placeholder prices), legal drafts marked
*pending review*, a build-time claims guardrail, privacy-first statistics; `/api/public` (no token): registry and plan
reads, a self-hosted proof-of-work bot check on every write, per-address and per-contact limits, requests and demos
through the lead rules, unsubscribe links, site events; self-service sign-up (`/signup` in the clinic app, pre-filled
from `?s=` / `?lang=`, only *available* / *partial* specialties) with a 24-hour e-mailed link that provisions a
**trial** clinic through the console's provisioning (main branch, roles, catalogue, templates, services, a lead with
source *trial*) and signs the Owner in — or sends them to set up the second factor first; the onboarding checklist on
the dashboard (nine steps computed from the clinic's data, hideable once the required ones are done; the first booking
stamps the minutes from sign-up); staff invitations (Users → *Invite by e-mail*, *Invited* badge, *Send again*, `/invite`
page; an invitation holds a plan seat; deactivating kills the link); the console funnel's visitor steps and median
minutes to the first appointment; deployment as a third Caddy site (`PUBLIC_SITE_ADDRESS`, `docs/operations/public-site.md`).

**Verified by the agent**: see the 031 row of the feature log (§6).

**Owner must still**: decide the brand and domain (D12 — placeholders `Clinic System` / «نظام العيادة»), real prices
and which plans are public (D4), have the privacy / terms / DPA drafts reviewed (legal), have the specialty coverage
texts reviewed clinically (D18), supply real screenshots for the tour, time the journey with five testers, set
`PUBLIC_CHALLENGE_SECRET` (≥ 32 characters) and the `PUBLIC_*` build arguments in production, and walk the site, a
sign-up (open the e-mailed link) and an invitation in a browser in both languages — the agent had no local browser.

### Visit page with buttons — hand-off (2026-10-19, `bugfix/visit-buttons`)

**Built (first version of the owner's tester's request)**: the visit opens with the patient card (name, file
number, phone, age) and a *This visit* card (date, file type = visit category, provider, appointment, cancel / reopen /
treatment finished) side by side; *Earlier visits* (last five, each opening its visit, *All visits* to the patient
file) under them; then a row of large buttons — *Complaint and notes, Diagnosis, Services, Dental chart, Periodontal
chart, Treatment plan, Documents, Summary* — each with its tick (018 marks) or count. One section shows at a time
(`?panel=` in the address; open visit → Complaint, finished → Summary); every section stays mounted so drafts survive a
switch. The old sticky step bar and the header's *Dental chart* shortcut are gone; the sticky header keeps the actions
and the patient strip. MVP §9 rule 16 revised. Dev database: 031 migrations applied, `npm run seed` re-run (the
quick-login doctors are now providers), `npm run db:roles` refreshed.

**Owner must still**: sit with the tester on the new layout and list what to remove or move (`docs/todo-later.md`).

### Reception walk fixes — hand-off (2026-10-19, `bugfix/reception-flow`)

**Fixed**: (1–2) the doctor list in *Book an appointment* and *Walk-in check-in* came from users marked *Provider*;
doctors created without that switch — and the two doctors of `npm run seed` — were never listed, and no screen could
change the switch afterwards. Users → *Edit roles* (now *Roles and booking*) holds the switch, turned on by itself when
the Doctor role is given; both dialogs say why the list is empty and link an Owner/Admin to Users; the walk-in dialog
shows a failed load. (3) The dashboard's waiting list (patients in the clinic today) and the Waitlist page (patients
waiting for a slot) were both «قائمة الانتظار»: the first is now «غرفة الانتظار» / *Waiting room* and shows
«قائمة انتظار الحجز (n)» linking to the second. (4) Dashboard, Appointments, Waitlist, Follow-ups and Visits are one
sidebar entry (*Dashboard*) with tabs across the top; each tab keeps its own address and shows only with its grant.

**Owner must still**: in an existing clinic, open Users → *Edit roles* for each doctor and switch on *Is Provider*
(or re-run `npm run seed` on a seeded development database); walk the booking and walk-in flows again.

### 030 dark-mode — hand-off (2026-10-19)

**What is built**: a dark value for every colour token of the shared kit (`packages/ui/styles/themes.css`, screen-only
so printing stays light) switched by `<html data-theme>`; four light-token corrections and two new tokens so both
themes reach WCAG 2.2 AA (faint text, success and warning are darker; `on-primary` replaces `text-white`; form
controls use `control-border`); the Light / Dark / System choice — a clinic `theme` preference (user menu, two clicks,
saved to the account, never saved during a support session) and an operator column (`platform_admins.theme`,
`PUT /platform/auth/me/theme`, header button + *My account* card); `theme-init.js` paints the first frame from the
browser's remembered choice (same-origin, CSP unchanged); light islands keep the tooth chart, perio graph / heat map /
3D view / radar, research plots, report bar charts and QR codes in their light colours; a theme preview in
`/dev/gallery`. MVP v1.25, constitution 1.4.3.

**Verified by the agent**: see the 030 row of the feature log (§6) — kit, clinic, console and server suites, lint,
typecheck, builds, migration safety; the contrast test computes every documented pair in both themes; a headless
local Chromium probe of the built sign-in page (throttled reload) recorded the first frames in the remembered theme.

**Owner must still**: walk every page in Dark, English and Arabic (`specs/030-dark-mode/quickstart.md` scenarios 1–10)
— the Chrome extension was connected only to a remote macOS browser, so the agent did not click through the app;
confirm the slightly darker light-theme faint text, warning colour and input borders (accessibility fixes).

### 029 production-observability — hand-off (2026-10-18)

**What is built**: the gap audit (`docs/operations/logging.md` appendix, replacing research.md Part A as the living
record); `service`/`env`/`version` + reference/user/clinic/operator/support-session/origin-reference on every line
(`config/logger.ts`); the event catalogue and `logEvent` (`shared/log/events.ts`); `errorFields()` (no echoed data —
fixes the Prisma-validation-message leak); the trusted-proxy reference rule; the route-pattern access/error lines
(survive Express's `baseUrl` reset on error propagation — built from `req.params`, not `req.route`); extended
masking (message content, codes, card data, names) and the patient guard; the two reproduced-and-fixed leaks
(`shared/channels/log.ts`, `shared/mailer.ts` + a `kind` field on every `sendMail` call); `instrumentWorker` /
`withJobContext` on all eight BullMQ workers; `timedCall` on every outbound provider (WhatsApp, SMS, SMTP, Meta
Graph, S3, error tracking); ~15 security-event call sites incl. a central `access.denied` in `utils/response.ts`;
the heartbeat; the platform drill route + console button + `src/cli/log-drill.ts`; the MVP spec (v1.24), the
constitution's 1.4.2 numbering note propagated to `specs/README.md` and `phases.md`.

**Deploy side** (done by a forked agent, not yet reviewed by a human): pinned image tags (`grafana/loki:3.6.17`,
`grafana/alloy:v1.20.1`, `grafana/grafana:12.4.12` — not `grafana-oss`, which stopped shipping tags in June 2026 —
`caddy:2.11.7-alpine`); `deploy/compose.observability.yaml`, `deploy/observability/*`; `deploy.sh` gains
`OBSERVABILITY=true`; a live Docker Desktop run found the store-outage test clean (50/50 lines, response times
unaffected) and most alerts firing, but **`obs-logs-stopped` fired at ~12.8 minutes, over SC-004's budget** — the
agent lowered the alert policy's `group_interval` 2m → 1m but did not re-run the drill; `obs-dependency-failing`,
`obs-process-crash`, `obs-volume-budget` and the `--errors` spike drill were not drilled live (no `log-drill` CLI yet
when that agent ran — it exists now). The agent reported Grafana 12 does not expand `${VAR}` in alert-rule files
(worked around with an `entrypoint.sh`) and that the API container cannot reach Loki/Grafana directly (the drill CLI
needs `--base-url` against a real deployment, or run from a container on the `observability` network).

**Verified by the agent before the merge (2026-10-18 evening)** — details in
`specs/029-production-observability/quickstart.md` *Recorded results*:
- Full server suite folder by folder (362 suites, 6 532 passed, 0 failed), admin 216/216, lint / typecheck / builds /
  migration safety clean; two stale tests in `tests/communication/channels.test.ts` updated to the 029 contract.
- SC-003: 2 147 debug-level lines from the auth, MFA, communication, platform and observability suites — zero
  personal-data hits.
- D14 budgets with the new logging on (built API, RLS on, pilot-plus dataset): every read within budget.
- A second staging drill on images rebuilt from the final code: `obs-error-spike` (via `log-drill.js --errors 60`),
  `obs-process-crash`, `obs-volume-budget`, `obs-dependency-failing` and the `obs-logs-stopped` re-drill all fired and
  e-mailed; the CLI drill found its line in 12–14 s; ten reference look-ups through Grafana as a Viewer answered in
  27–116 ms with the proxy + API lines, user, clinic, duration and status. Fixed: the dependency alert summary's
  `[no value]` text; platform-realm `auth.login.failed` lines now carry the caller's address (they logged `ip: null`,
  so `obs-signin-burst` could not group console sign-in failures by address — passkey verification still has no
  address at hand). Documented: a one-off container that exits within Alloy's 15-second discovery window is not
  collected (runbook *Short one-off containers*).

**Owner must still**:
- Create personal Grafana accounts before go-live (`docs/operations/go-live-checklist.md` D5/D6/D7); set
  `GRAFANA_ALERT_EMAILS`.
- Time the 60-second test once by hand in the Grafana screen (paste a reference into *Request by reference*) — the agent
  measured the same query through Grafana's API, but the local browser was not connected for the click-through.
- Run the console's *Run logging drill* once against a real deployment with the observability stack (verified on the
  dev server and via the CLI drill on staging, not through the console + Loki together).
- Review the deploy-side work (compose files, Caddy, Grafana provisioning) — it was not covered by a second pair of
  eyes beyond its own architecture tests and the two drills.
- Re-enable GitHub CI when ready (`docs/todo-later.md`); until then, O10's checks are run locally before every push.

**Known gaps / left for a follow-up pass** (acceptable for a first implementation, not audited further given scope):
security events cover the main sign-in/permission/rate-limit paths but not every platform-auth corner (e.g. passkey
enrol/verify); `message.dispatch.failed`'s `channel` field is `'unknown'` (the send job only carries the message id,
not its channel — would need a small repository read to fix); S3 "not found" reads (normal 404s inside `open()`)
are logged as `outcome: 'error'` by `timedCall` rather than suppressed; Loki / Grafana lines that carry their own JSON
`service` field (e.g. `cluster`, `http`) get that value as their `service` label (still low-cardinality).

### 027 platform-core — hand-off (2026-10-12)

**Owner walks still needed**: the console in en and ar (sign-in with a real authenticator app, create a clinic, suspend / reactivate and watch the clinic app's banner, Channels tab, Staff search, Health); WhatsApp Embedded Signup with a Meta test app (`META_APP_ID`, `META_APP_SECRET`, `META_EMBEDDED_SIGNUP_CONFIG_ID`); the e2e stack (`e2e/console.spec.ts`, needs docker) has never been run.

**T103 UI pass (done with the limits below)** — walked with Claude-in-Chrome against the dev servers in Arabic/RTL: Overview, Clinics list, Create clinic, Clinic page (Channels tab). Phone width could not be set by resizing the window, so every console route was loaded in a 390 px iframe: no horizontal overflow on any page; the menu becomes a scrolling strip. Improvements made in this feature's own pass: Channels tab, Create-clinic form with slug pre-fill, Staff search in three clicks, Health with one-click retry, `common.save` key added to the admin locales. Left: the English walk of Staff search / Health / Create clinic against a live API (the dev API on :5000 was started before those routes existed and answers 404 for them until it is restarted); keyboard-focus order and contrast were not measured beyond the kit's token tests; the sign-in language follows the browser's stored choice.

**Known limitations**: the full server suite was never run as one process (it runs out of memory here) — it was run folder by folder; `tests/communication/notifications.test.ts` ("caches the unread count") fails with or without 027; gallery screenshot comparison (T032) not done; Docker / compose builds untested; `scripts/seed.ts` and `cli/bootstrap.ts` still call `organizationService.createOrganization` (kept for CLI/demo/tests) instead of the console's provisioning routine; performance budgets measured in-process on the test database (list p95 ~16 ms, detail ~39 ms at 50 organisations), not against a production-like stack.

**T104 Dev sign-in**: with `DEV_QUICK_LOGIN=true` in `server/.env` and `NODE_ENV=development`, the console's sign-in page shows a *Dev sign-in* button that signs in the oldest active platform owner without password or code (create one first with `platform-bootstrap`). Absent in test/production (server test) and in a production bundle (`admin` `build:check` scans the build).

**T100 verification (2026-10-14, serial, folder by folder)**: server 46 test folders green except two items listed below; client 4 shards green (a few slow-timeout flakes in shards 1–2 pass when run alone: AdminBranchSettings, DentalChartSection, Encounter, PerioCompare, DevQuickLogin); admin 92; packages/ui 159; lints and type-checks clean; client / admin / server builds green; a single `react@19.3.0`; migration-safety script finds no diff against `origin/master` (stale local ref — migrations are expand-only by construction). **Not done**: e2e run (needs docker), image builds, the quickstart scenarios walked by hand in en and ar, the full suite as one process. Server failures that predate 027: `tests/communication/notifications.test.ts` (unread-count TTL) and `tests/reports/dashboard.test.ts` "answers with the cache store down" (the session check from 026 needs Redis, so mocking `redis.get` away returns 503).



### 028 platform-commerce-growth — hand-off (2026-10-18)

**State**: all 113 tasks done on branch `028-platform-commerce-growth`; verified (server suite folder by folder as `clinic_app`, client 8 shards, admin, lint, typecheck, builds, bundle 249.9/267 KB — numbers in `specs/028-platform-commerce-growth/quickstart.md`). **Merged 2026-10-18** (`402b4cb4`; it waited for the owner's request at hand-off time).

**Hand-off note, owner machine, 2026-10-18 (re-check with `npm run db:roles` and `node dist/cli/rls-check.js` before relying on it)** - what the owner had to do before the dev environment isolated clinics: point dev `DATABASE_URL` at `clinic_app` and add `DATABASE_BYPASS_URL` in `server/.env`, run `npm run db:roles`; the dev database `clinic_system` has a stale checksum for migration `20261014100100_commerce_growth` (edited after it was applied) and has not had the 028 migrations — reset it (wipes) or repair by hand. The agent's walk used a throwaway database `clinic_system_dev028` (can be dropped).

**Owner walks still needed** (console writes need an authenticator step-up): create the operator with `platform-bootstrap`; plans / limits / feature switches; a trial clinic and `trials-tick --at`; the Owner's authenticator set-up screens; a support session (read-only and full) with the banner; passkeys on a real device; leads, registry, demand, funnel; announcements; the E2E run (`npx playwright test` — `support-session.spec.ts` and `entitlements.spec.ts` are written but unrun).

**Decisions / deviations to know**: a live clinic override beats the global flag (P32 reworded); `MFA_ENFORCE_PRIVILEGED` (default on, forced on in production) — the test harness turns it off; Enterprise has fixed id `00000000-0000-4000-8000-0000000000e1` and is the default for `organizations.plan_id`; test-only triggers give each directly-inserted organisation Dentistry; Meta/Embedded Signup and the public API/site (029) are untouched.

**Known limitations**: merging two leads cannot be undone; lead page assigns only to self; critical announcements use a separate bar; plan/specialty changes reach announcement audiences within the 60 s cache window; the console passkey prompts were tested only against a mocked WebAuthn API; one single-process jest run of the whole server suite stalled with no output (cause unknown) — the suite is run folder by folder.

### 055 dev clock (branch `055-dev-clock`, 2026-10-31, MVP v1.55 — NOT merged, Lane 3: waits for the owner's "merge")

**Built**: development-only time travel. `DEV_TIME_TRAVEL=true` plus an explicit `NODE_ENV=development` mount `GET/PUT/DELETE /api/v1/dev/clock` (loopback + same-site, Redis `dev:clock:offset_ms`, no migration); `shared/dev-clock.ts` swaps `globalThis.Date` for a Proxy (no-argument `new Date()`, `Date.now()`, `Date()` shift; every other form is real). The client installs the same shift before render in dev builds only; the header *Dev clock* control (badge, −1 / +1 day, date, Reset) calls the API then reloads. No control in `admin/`.

**Verified by the agent**: server shared 7/7, dev routes 18/18, architecture 4/4 (all 28 architecture files pass); client typecheck clean, lint = existing warnings only, new files 12/12, vitest shards 1–4 = 748 + 857 + 1018 + 685 passed (1 skipped), `build:check` 263.0 KB of 267 KB, no dev-clock code in `dist` (only the locale JSON strings).

**Owner to test by hand**: set the server `.env` flags, open the clinic app, use the header control to move to tomorrow and last week and check Today / appointments follow it; Reset returns to real time; confirm there is no control with the flag off or in a production build.

**Known limitations**: modules that call `new Date()` at import time in the client keep real time; a date change shifts by whole days, so it can be an hour off across a DST change; database defaults, timers and Redis TTLs stay real; SC-001 (`GET /appointments/today` follows the clock) has no automated test.
