# Tasks: Three-Decimal Currencies (FIN-04)

**Input**: [spec.md](./spec.md), [plan.md](./plan.md). Lane 3. Tests written first and seen failing. Tests run only after
044's gate frees the machine (one test process at a time).

## Phase 1: Setup
- [X] T001 Worktree `../clinic_system-045` on branch `045-three-decimal-currencies` from `master` (65ebd74)
- [X] T002 Map of every two-decimal assumption (search agent, recorded in plan.md)
- [X] T003 MVP spec v1.43: §12 *Money precision* rule, §19 column precision note, version history

## Phase 2: Foundation — minor digits (US1, US2)
- [ ] T004 Tests: `currency-units` fixture + server/client parity tests; billing fixture `toMinor` digits 2/3 + fils cases
- [ ] T005 `shared/currency-units.ts` + client mirror; billing-math `toMinor` / `fromMinor`; `money` / `roundMoney` digits
- [ ] T006 `organizationService.currencyDigits` (cached, invalidated on currency change)

## Phase 3: Schema and server paths (US1, US2)
- [ ] T007 Tests: `tests/billing/three-decimals.test.ts` (KWD clinic end to end, SAR unchanged), migration values test
- [ ] T008 Migration `money_three_decimals` (42 columns → numeric(13,3), rollback-safe note); schema
- [ ] T009 `clinicMoneyBody` + every clinic money validator; billing-settings fee regex; report `min_balance`
- [ ] T010 invoice (calc, service, credit), payment, insurer-payment, billing, encounter visit-category, treatment-plan,
      service, billing-settings answers in the currency's digits
- [ ] T011 Reports (revenue, outstanding, dashboard, service, csv), segment SQL casts + filter values, message
      placeholders, communication triggers
- [ ] T012 Architecture test: no cents / two-decimal helpers on clinic billing paths

## Phase 4: Clinic app (US3)
- [ ] T013 Tests: formatMoney KWD en/ar, inputs step 0.001, mirrors (math, placeholders, segment filters)
- [ ] T014 `utils/currencyUnits.ts`, `formatMoney`, `useCurrency`; every money input step; `toFixed(2)` / `'0.00'` sites;
      `api/payments.ts`, `InsurerPaymentDialog`, prints `InvoiceReport` / `CreditNoteReport`

## Phase 5: Polish
- [ ] T015 Full local gate (server, clinic, console, kit, site; lint, types, builds, migration checks)
- [ ] T016 Docs: phases, specs/README, status report, CLAUDE.md, todo-later (F-6 answered), audit sign-off note
- [ ] T017 Report to the owner — merge after 044, on "merge"
