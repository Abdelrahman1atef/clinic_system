# Unpaid admission and consultation fee visibility

Owner request: 2026-12-04. Implements MVP §8 rule 22, §9 visit detail, §12 rules 28–29 and §13 notifications.

## Analysis

- Reception already has `POST /appointments/:id/admit-unpaid`, requiring a trimmed 3–300 character reason. It preserves arrival time, scope, audit and early-arrival restrictions.
- Encounter detail selects appointment metadata without the admission reason. The doctor cannot see the explanation while working.
- Admission emits waiting-room activity but no dedicated management notice explaining the exception.
- A live reception invoice owns the consultation charge. Visit completion deliberately excludes that charge from the service invoice, preventing duplicate debt. Visit billing already links both invoices, but invoice detail does not expose the reception bill.
- Existing local changes include accounting and billing permissions. Preserve them; no schema migration is needed for this work.

### Expected scenarios

Illustrative amounts below are patient shares after any coverage and tax calculation.

| Scenario | Reception consultation | Service bill | Expected behavior |
|---|---|---|---|
| Patient pays 200 before the visit, then receives 100 of services | Paid, balance 0 | Balance 100 | Show both references and the consultation payment; collect only the service balance. |
| Patient cannot pay 200 and reception admits with a reason | Still due, balance 200 | Balance 100 | Doctor sees the reason; managers receive a notice; both debts remain visible and collectible on their original invoices. |
| Admission exception with no reception invoice prepared | None yet | Existing completion rules include the consultation | Never create a second charge just to display context. |
| Free follow-up or treatment session | Existing zero-fee rules | Existing service billing rules | Do not invent an unpaid exception or a new charge. |
| Reception invoice cancelled | Cancelled reference excluded | Existing billing rules decide the consultation | Do not display a cancelled invoice as a live debt. |
| A payment is recorded later | Original invoice updates | Service totals unchanged | The admission reason remains historical evidence, not an assertion that payment is still missing. |

The current `admit-unpaid` transition already uses a conditional status update, so two concurrent admission attempts cannot both succeed. Each successful admission has a distinct notification event key; retries cannot produce another successful transition. A later genuine readmission can create a new notice. Notification delivery retains the existing asynchronous event mechanism and does not reverse a successful admission if delivery fails.

Management review uses the existing notification read/acknowledgment mechanism and the immutable appointment audit trail. An approval queue or an advance authorization step is outside this request. The dedicated notices are restricted to active system Owners/Admins authorized for the branch and the assigned provider; other clinics, inactive staff and ordinary reception staff receive no dedicated reason notice.

## Plan

1. Carry the existing reason into encounter detail and show a persistent bilingual warning on the visit. This records an admission exception, not a waived fee or a claim that the fee is still unpaid.
2. Emit an explicit admission event after the successful transition. Notify the assigned doctor and active, branch-authorized system Owners/Admins, with patient, actor, reason and appointment link. Reuse the notification store, event error isolation and audit trail. No advance management approval is required.
3. Add the linked reception invoice to service invoice detail: original reference, status, billed total, payment amount for full readers, and remaining patient balance. Show it beside the bill and in its PDF, retaining separate invoice totals and preventing a second consultation charge.
4. Verify reason validation, scoped doctor access, management recipients, duplicate admission refusal, fee visibility after completion, and no duplicate consultation charge with automated server/client tests. Use disposable PostgreSQL on 5434 only; no browser checks.

Admission remains one action and a reason dialog. Doctor and invoice readers see the new context immediately; the linked consultation bill opens in one click.

## Verification

- First invoice screen/report run: 40 tests passed.
- First complete focused server run: 24 passed, one existing collector-redaction assertion failed because the local doctor role now includes Payments Read (own). The regression suite now explicitly removes that grant in its fixture so it continues to verify redaction for a doctor without payment access.
- Final focused server run: four suites, 26 tests passed, including management recipient isolation and invoice/consultation regressions.
- Final client invoice/report/waiting-room run: four suites, 53 tests passed. The focused doctor visit notice test also passed (one selected, 81 unrelated visit tests skipped); its existing unmocked reads emit jsdom network errors.
- Final client and server typechecks passed.
- Client/server lint passed with existing warnings. Client typecheck initially found five unused imports in the locally modified navigation; only those unused imports were removed.
- The initial database setup encountered a configuration override to `clinic_system_test` on port 5433, applied a pending migration there, and was stopped. Subsequent runs explicitly set all database overrides and preflight the resolved test host. The feature's test database is `clinic_admission_test` on disposable port 5434; this feature adds no migration.
- The broad client visit suite was stopped after repeated jsdom network errors without a completed summary. The focused visit notice and complete waiting-room suites subsequently passed.

### Reproduction commands

For the server run, explicitly set `TEST_DATABASE_URL`, `DATABASE_URL` and `DATABASE_MIGRATION_URL` to the same owner connection for `clinic_admission_test` on port **5434**, and confirm the resolved host before starting. The checked-in/default `.env.test` connection must not be used unchanged for this run.

```text
server: npm test -- --forceExit tests/appointments/admit-unpaid.test.ts tests/appointments/unpaid-reviewers.test.ts tests/billing/visit-consultation.test.ts tests/billing/visit-billing.test.ts
client: npx vitest run src/test/pages/Invoice.test.tsx src/test/reports/billing-reports.test.tsx src/test/components/appointments/TodayCard.awaiting.test.tsx src/test/components/appointments/AppointmentDialog.awaiting.test.tsx --maxWorkers=1
client: npx vitest run src/test/pages/Encounter.test.tsx -t "shows reception admission reason" --maxWorkers=1
both: npm run typecheck
both: npm run lint
```

Jest's existing queue/Redis handles required `--forceExit`; the recorded server run completed with a passing test summary before exit. No browser checks were performed.
