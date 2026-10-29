# Tasks: Bill hand-off (052)

**Input**: [spec.md](./spec.md), [plan.md](./plan.md), [mvp-amendment.md](./mvp-amendment.md). Lane 3 (owner "go" 2026-10-28;
merge only on "merge"). Tests first, seen failing. One test process on the machine; heavy server folders one file per
process (AGENTS.md §3). `- [ ] T### [P?] [US?] what — paths`. US1 send bill · US2 supplementary invoice · US3 free
follow-ups · US4 collected by · US5 cancel guard.

**Written 2026-10-28 by the agent on `052-bill-handoff` (stacked on 051), uncommitted.** Every test below was written first
and **not run (agent had no test runner)** — the machine had < 0.5 GB free RAM and another worktree's gate was running. The
owner's override of the spec draft: new clinics start with `free_follow_ups` = 1 (the application sets it), existing clinics
keep NULL and get a recommended *Finish setup* item. Renumbered: §9 rule 28, §12 rules 38–39, §21 Billing 24–31, Clinic
Workspace 12–15, migration `20261029130000_bill_handoff`.

## Phase 1: Setup
- [X] T001 Branch `052-bill-handoff` (stacked on 051 with 045 merged in — prepared by the main session); conflict check not
      needed (stacked branch, no other open branch on these files); `quickstart.md` written (gate log, rollback, click counts)
- [X] T002 MVP v1.50 from `mvp-amendment.md` into `docs/mvp-specification-v1.md` (version entry, §5, §8, §9, §12, §15, §19,
      §20, §21, §22) — renumbered to the next free numbers
- [X] T003 Owner decisions 2026-10-28 → `docs/todo-later.md` (`052` block; A8-2 ticked as answered by D3b)

## Phase 2: Tests first (red not recorded — not run (agent had no test runner))
- [X] T004 [P] [US3] `server/tests/fixtures/visit-category-reference.json` (+9 cases: limit reached, treatment sessions,
      new anchor resets, two allowed, in-progress / cancelled not counted, another doctor, closed case, null = old answer,
      the card's own visit left out) + runner `freeFollowUps` + "old cases unchanged" check; allowance block in
      `server/tests/workspace/visit-category.test.ts` (PUT 1–20 / null / 0 / 21 / 1.5 / "x" / "" / true, audit, answer +
      new visit + board card, treatment session vs cancelled service, setting lowered later); the two `toEqual` answers
      gained `free_follow_ups: null`
- [X] T005 [P] [US3] `server/tests/billing/free-follow-ups.test.ts` — new clinic 1 / older clinic NULL; second review charged
      on the check-in invoice, the board `consultation_fee`, the walk-in answer and the doctor's walk-in refusal; first review
      free; treatment sessions; new window; 100 % discount and *Mark no charge*; NULL = as before
- [X] T006 [P] [US1] `server/tests/billing/send-bill.test.ts` — 201 + audit + nothing moved; cash on an insured patient;
      expired card; rule 29 (409 `paid_at_check_in`, then procedures only); 409 `free_follow_up` / `no_fee` /
      `covered_by_plan` with nothing stored; `setup_required`; resend keeps hand line + discount; route switch; emptied
      draft withdrawn; three sends at once = one draft; close keeps `bill_as`; other doctor 404, Admin / Owner allowed;
      Receptionist / Assistant / Accountant 403, anonymous 401; other branch / organisation 404; closed 409
      `visit_closed`, cancelled 409, inactive patient 409; validation 422; billing module off 403
- [X] T007 [P] [US1] `server/tests/billing/bill-as.test.ts` — default coverage on completion / manual / plan drafts; refresh and
      Owner-reopen re-completion keep cash; `PUT /invoices/:id` `bill_as` (Receptionist 200 + audit, back to coverage,
      doctor 403, `insurance` / null 422, issued 409); a plan draft switched
- [X] T008 [P] [US2] `server/tests/billing/supplementary-invoice.test.ts` — send→issue→pay→add→send; `unchanged` +
      `billing.route_frozen`; close with new work; Owner reopen→add→close (A8-2); *Create invoice* on a closed visit; second
      draft refused by the index; numbered at issue, attributed to the visit's doctor; Today card draft first (`source`);
      rule-35 row on the first invoice; *Mark no charge* refused; *Visits to invoice* lists an open visit's stale draft
- [X] T009 [US2] `server/tests/billing/invoice-from-visit.test.ts` re-completion case (the issued invoice unchanged **and** a
      supplementary draft with *Late*); a supplementary-invoice case in `server/tests/billing/provider-income.test.ts`
- [X] T010 [P] [US4] `server/tests/billing/visit-billing.test.ts` — rows → invoice (line, plan, none; a cancelled invoice
      ignored); check-in consultation; `collected_by` net of a refund for Accountant / Owner / Receptionist, `null` for the
      doctor; other doctor 404, assistant 403, anonymous 401; invoice detail `received_by_user` (doctor summary `[]`);
      `can_bill_insurance` valid vs expired card
- [X] T011 [P] [US5] `server/tests/encounters/cancel-billed-visit.test.ts` — issued → 409 (number named, en + ar, nothing
      moved); invoice cancelled → 200; paid + partial credit 409, refunded + fully credited 200; a draft still cancelled; a
      supplementary invoice named; issue ∥ cancel race (3 rounds, never a cancelled visit with an issued invoice)
- [X] T012 [P] `server/tests/rbac/matrix.test.ts` (+ `/bill` `invoices:send`, `/billing` `invoices:read`, the pair's
      defaults and qualifier), `tests/architecture/auth-matrix.test.ts`, `tests/audit/registry.test.ts`,
      `tests/migrations/bill-handoff-grants.test.ts` (data steps twice, custom roles none, index swap, no organisation row
      rewritten, CHECK, rollback); also `tests/onboarding/onboarding.test.ts` (recommended item) and
      `tests/platform/provision.test.ts` (a console clinic starts with 1)
- [X] T013 [P] Client — `client/src/test/pages/Encounter.invoice.test.tsx` (052 block: buttons by `can_bill_insurance` and
      grant, chips, *Send again*, refusal toast, Arabic), `test/components/encounters/VisitServicesCard.test.tsx` (*Collected
      by*), `test/pages/Invoice.test.tsx` (*Bill as*, cash line, *Received by*), `test/components/billing/BillingTab.test.tsx`,
      `test/components/appointments/useTodayActions.052.test.tsx` (in-progress sent bill; `source: check_in`),
      `test/pages/AdminOrg.window.test.tsx` (free follow-ups)

## Phase 3: Migration and permission
- [X] T014 `server/prisma/migrations/20261029130000_bill_handoff/migration.sql` + `server/prisma/rollback/20261029130000_bill_handoff.sql`
      + `server/prisma/schema.prisma`; `node scripts/check-migration-safety.mjs` — not run (agent had no test runner)
- [X] T015 `server/src/config/permissions.ts` `invoices`/`send` after `discount` (module `core.billing` by resource)

## Phase 4: Server — free follow-ups (US3)
- [X] T016 [US3] `server/src/shared/visit-category.ts` (`has_procedures`, `freeFollowUps`)
- [X] T017 [US3] `modules/encounter/encounter.repository.ts` (`findVisitHistory` → `VisitHistoryRow` with `has_procedures`,
      `findCategorySettings`), `encounter.service.ts` (`DEFAULT_CATEGORY_SETTINGS`, `categoryOfNewVisit`),
      `encounter.visit-category.ts` (answer + board)
- [X] T018 [US3] `modules/organization/organization.{constants,validator,service}.ts` (`FREE_FOLLOW_UPS`,
      `NEW_CLINIC_FREE_FOLLOW_UPS`); `platform-tenant.service.ts` `provisionTenant`; `server/scripts/seed.ts`; the demo and
      bootstrap CLIs follow through `createOrganization`; `modules/onboarding` recommended item `free_follow_ups`

## Phase 5: Server — send, supplementary, plural invoices (US1, US2)
- [X] T019 [US1] `modules/invoice/invoice.repository.ts` — `findVisitInvoices`, `findDraftByEncounter`, `lockVisitInvoices`,
      `hasOtherVisitInvoice`, `findLiveByEncounters` (all rows), `except` lists, `findVisitConsultationLine`,
      `findLineOwners`, `findInvoicePayments`, `DETAIL_INCLUDE` receiver (`findLiveByEncounter` removed)
- [X] T020 [US1] `invoice.service.ts` `snapshotOn(…, billAs)`, `snapshotColumns`, `writeDraft`, `refreshInvoice`,
      `REFRESHED_FIELDS`, `updateInvoice` + `routeSnapshot`; `invoice.validator.ts` (`bill_as` on PUT); `HEADER_FIELDS`
- [X] T021 [US2] `encounterLines` supplementary rule; `shownInvoice`; `visitConsultation`, `todayInvoices`, `todayBillingStates`
- [X] T022 [US1] `sendVisitBill` + audit; `validateSendBill`; `invoice.controller.ts`; `invoice.routes.ts`
      (`encounterBillRoutes`); `server/src/app.ts`; `modules/audit/audit.registry.ts` (`bill`)
- [X] T023 [US2] `draftOnCompletion` (+ `supplementOnCompletion`), `invoiceForEncounter`, race fallbacks, `waiveVisit`,
      `cancelDraftOfCancelledVisit`, `assertConsultationDecided`
- [X] T024 [US1] `invoice.hooks.ts` `source`; `modules/billing/billing.{repository,service}.ts` (`stale_draft` + open visits)
- [X] T025 [P] `server/src/config/locales/{en,ar}` (messages, refusal keys, field names)

## Phase 6: Server — collected by, cancel guard (US4, US5)
- [X] T026 [US4] `visitBilling` (service, repository, Payments Read check, `toUnits`/`fromUnits`), GET route, controller
- [X] T027 [US4] `presentDetail` `received_by_user`; `DETAIL_INCLUDE` receiver
- [X] T028 [US5] `shared/clinical-hooks.ts` `beforeEncounterCancel` / `runBeforeEncounterCancel`; `encounter.service.ts`
      `cancelEncounter` (inside `updateAlongside`); `invoice.hooks.ts` registration; `assertVisitCancellable`
- [ ] T029 Server green: billing, encounters, workspace, rbac, audit, migrations, architecture, appointments, reports;
      `npm run typecheck`, `npm run lint` — not run (agent had no test runner)

## Phase 7: Clinic app
- [X] T030 [P] `client/src/api/invoices.ts` (`sendBill`, `visitBilling`, `BillAs`, `received_by_user`, `bill_as`),
      `api/organizations.ts` (`free_follow_ups`, `FREE_FOLLOW_UPS`), `api/appointments.ts` (`source`), `api/onboarding.ts`
- [X] T031 [US1] `client/src/pages/Encounter.tsx` (Services slot, `visitBilling` read, `collection` prop)
- [X] T032 [US4] `client/src/components/encounters/VisitServicesCard.tsx` + `CollectedByCell.tsx`
- [X] T033 [US1] [US4] `client/src/pages/Invoice.tsx` (*Bill as*, cash line, *Received by*); `components/billing/BillingTab.tsx`
- [X] T034 [US1] `client/src/components/appointments/useTodayActions.tsx` (sent bill on an In-progress card — the card and the
      waiting table draw it)
- [X] T035 [US3] `client/src/pages/AdminOrg.tsx`
- [X] T036 [P] `client/public/locales/{en,ar}/translation.json`, `help.json` (`complete_visit`) — the `e2e/reception.spec.ts`
      *Send bill* step is **not done** (left for when the machine can run the stack; `docs/todo-later.md` *052*)
- [ ] T037 Client gate: typecheck, lint, `vitest --shard=k/4` ×4, `npm run build:check` — not run (agent had no test runner)

## Phase 8: Polish and docs (AGENTS.md §7)
- [ ] T038 Full local gate (AGENTS.md §3) incl. migration rows; numbers in `quickstart.md` + status-report row — not run
      (agent had no test runner)
- [X] T039 `phases.md` Phase 6 item, `specs/README.md` row, `docs/status-report.md` row `GATE052` + hand-off, `CLAUDE.md`
      `# 052`, `docs/todo-later.md` (A8-2 ticked + walks), `docs/owner-actions.md` (*Free follow-ups* = 1), user stories
      EN + AR (US-DOC-06, US-REC-09, the organisation settings), help
- [X] T040 Independent review of the money paths (fresh agent, code only). Fixed: `redoDraft` reasons over all of the visit's
      invoices and answers with the first one when an emptied supplementary draft is withdrawn (new case in
      `supplementary-invoice.test.ts`); `sendVisitBill` lock order (invoice rows, then the billing lock) + status re-read in
      its transaction; `completionFor` re-dispatch when a draft appears under the lock; a draft issued as the visit closes →
      supplementary path. Three edges left to the owner (`docs/todo-later.md` *052*). Not run (agent had no test runner)
- [ ] T041 Owner walk with the dentist; report (AGENTS.md §4); merge only on "merge"

**Order**: T001–T003 → T004–T013 (parallel) → T014–T015 → US3 (T016–T018) ∥ US1/US2 (T019–T025) → T026–T029 →
T030–T037 → T038–T041.
