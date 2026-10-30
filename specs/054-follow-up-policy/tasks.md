# Tasks — 054 Follow-up policy

**Input**: [spec.md](./spec.md), [plan.md](./plan.md). Lane 3 (owner go 2026-10-30; merge on "merge"). Tests first, seen
failing. One test process on the machine; heavy server folders one file per process. `- [ ] T### [P?] [US?] what — paths`.

## Phase 1 — Setup
- [ ] T001 Branch `054-follow-up-policy` is pushed with these specs; `git merge origin/master` first (v1.53 must be on master
      — if `bugfix/clinic-feedback-2026-10-30` is not merged yet, ask the owner or stack on it); conflict check (AGENTS §2)
- [ ] T002 MVP v1.54 amendment in `docs/mvp-specification-v1.md`: version entry; §5 Organization `follow_up_policy_confirmed_at`
      row; §8 Appointment `visit_category` row + rule 18 card field `follow_up_basis`; §9 rule 23 rewritten per FR-001–FR-004
      (keep the 052 allowance text, now counting arrivals); §12 rule 14/28 note (the fixed category); §19 column; §21 Clinic
      Workspace rows (no-visit anchor, open-visit anchor, allowance reset, window passed); §22 step
- [ ] T003 `quickstart.md` (gate log, rollback, click count of the policy card: Billing settings → card → Save = 2 clicks)

## Phase 2 — Tests first (run red)
- [ ] T004 [P] [US1–US4] `server/tests/fixtures/visit-category-reference.json` + its runner: arrival cases of FR-012
- [ ] T005 [P] [US1] `server/tests/workspace/visit-category.test.ts`: no-visit anchor, open-visit anchor, `follow_up_basis`
      in the answer and on the Today card
- [ ] T006 [P] [US2/US3] `server/tests/billing/free-follow-ups.test.ts`: 30 days / 2 → day 0, 15, 30, 31, 40; 14 days → day 15
      charged; check-in invoice fee and walk-in fee follow the fixed category; encounter copies it (FR-003)
- [ ] T007 [P] [US4] closed case ends the window (existing case test extended)
- [ ] T007a [P] the owner document's §5.1 example (SC-004a), the policy snapshot (FU-005: settings changed after the anchor do
      not move its window/count) and two parallel check-ins for the last free follow-up (FU-008: `Promise.all`, one free) —
      `server/tests/billing/free-follow-ups.test.ts`
- [ ] T008 [P] [US6] onboarding item `follow_up_policy` replaces `free_follow_ups`; stamp on first save; Owner only; audited —
      `server/tests/onboarding/onboarding.test.ts` + the billing-settings / organization tests
- [ ] T009 [P] migration replay `server/tests/migrations/follow-up-policy.test.ts` (backfill from encounter; no-encounter arrival
      with a paid new-consultation line → new_consultation; else NULL; stamp where `free_follow_ups` set; rollback)
- [ ] T010 [P] [US5/US6] client: `FollowUpBasisNote` (each reason, en + ar), the four placements, the Today chip, the policy card
      (save sends the fields, to-do clears) — `client/src/test/...`

## Phase 3 — Server
- [ ] T011 Migration `<ts>_follow_up_policy` + `prisma/rollback/<ts>_follow_up_policy.sql`; `schema.prisma`; `npx prisma generate`
- [ ] T012 `shared/visit-category.ts`: arrival entries, anchor/allowance per FR-001/004, `basis`
- [ ] T013 `shared/arrival-category.ts` seam; encounter module registers the implementation; repository `findArrivalHistory`
- [ ] T014 Arrival writes (under the advisory lock, FR-004b) stamp `appointments.visit_category` and, for a new consultation,
      the two policy snapshots (FR-004a);: `appointment.service` check-in / early check-in / walk-in /
      admission paths, encounter-without-appointment walk-in
- [ ] T015 `createEncounter` copies the fixed category; `visitCategoryOf` / `boardCategories` read it and return `follow_up_basis`
- [ ] T016 Fees and no-charge read the fixed category (`invoice.service` check-in, walk-in, `draftOnCompletion`); reports unchanged
      except reading the encounter's category as before
- [ ] T017 Settings endpoint accepts the policy fields + stamps `follow_up_policy_confirmed_at`; onboarding item; locales en + ar

## Phase 4 — Client
- [ ] T018 `client/src/api/*` types (`follow_up_basis`, policy fields); `components/appointments/FollowUpBasisNote.tsx`
- [ ] T019 Placements: `BookAppointmentDialog`, `WalkInCheckInDialog`, `AppointmentDialog`, Today chip (`useTodayActions` →
      `TodayCard`, `WaitingTable`)
- [ ] T020 `AdminBillingSettings` *Follow-up policy* card (window, count / No limit, default follow-up fee, one Save, anchor
      `#follow-up-policy`); remove the two inputs from `AdminOrg` (or link to the card); `OnboardingChecklist` item
- [ ] T021 Help topic `follow_up_policy` (en + ar `public/locales/*/help.json`, `helpTopics.ts`)

## Phase 5 — Polish
- [ ] T022 Gate (plan.md) — numbers into `quickstart.md`; fix only what this feature broke
- [ ] T023 Docs: `phases.md` item, `specs/README.md` row, `docs/status-report.md` feature row + hand-off, `CLAUDE.md` `# 054`
      block, `docs/todo-later.md` (decided 2026-10-30: new clinics 14 days / 1; treatment sessions exempt — D5)
- [ ] T024 Commit, push the branch, report (AGENTS §4) and wait for the owner's "merge"; tick the queue entry
