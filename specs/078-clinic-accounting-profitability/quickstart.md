# Automated acceptance rehearsal

## Implementation run log

- 2026-12-03: An initial aborted attempt inherited the port 5433 URL from `.env.test`; it applied the four accounting migrations to `clinic_system_test` before tests started. This was an accidental target selection. No test files ran in that attempt. The test command was then rerun successfully against the required disposable database below. Future runs must set `TEST_DATABASE_URL` explicitly.
- 2026-12-03: `npm test -- --runInBand tests/accounting tests/rbac/accounting-grants.test.ts` — 3 suites and 6 tests passed against disposable PostgreSQL `clinic_w0_pg` on port 5434. The run applied migrations `20261203120000` through `20261203123000`.
- 2026-12-03: `npm run typecheck` in `server/` — passed (server source and test TypeScript projects).

## Verification assignment and implementation gates

The implementing agent owns the automated checks below. These are planned acceptance checks; passing results must be recorded during implementation. All T001–T025 tasks remain open at planning handoff.

| Requirements | Assigned tasks and automated coverage | Completion gate |
|---|---|---|
| FR-01/02 | T001, T004–T006: permission matrix, openings, currency race, fresh activation and pending Owner reminders | Reconciled openings replay once; all four optional reminders permit activation and reconciled close |
| FR-03/04/05 | T007–T010: revenue tests and allocation, advance and payer-review component tests | Delivery revisions, credits, tax and settlement conserve balances; source-commit failure recovers without duplicate revenue or cash |
| FR-06/07/08 | T011–T015: costs tests and supplier, stock, schedule and payroll component tests | Both stock methods, late variance, schedule rounding and payroll row replay match independent expected amounts |
| FR-09 | T016–T018: reconciliation tests and bank-import component tests | Forced receipt/count/void orderings preserve actual custody; overlapping bank imports and fees post once |
| FR-10/11 | T019–T022: month-close tests and summary, close and report component tests | Both close lock orderings, immutable publications, dependent reapproval, allocation conservation and export parity pass |
| FR-12 | T001, T023, T024: RBAC, architecture and client tests | Tenant/branch isolation, independent approval, payroll privacy, support restrictions, download reauthorization, EN/AR and keyboard states pass |
| SC-01/02/03 | T019, T023–T025: complete two-month rehearsal and regression gates below | Every independent balance matches to the minor unit; replay, access and published-version cases pass |

Run one test process at a time against disposable PostgreSQL `clinic_w0_pg` on port 5434. Record the exact command, passing/failing counts and relevant failures in the rollout evidence under `docs/operations/` (T025). A run with zero tests or no completion summary does not satisfy a gate. Component checks cover the specified viewport states without a browser walkthrough. Mark an implementation task complete only after its work and assigned checks pass; the checked specification-quality checklist is not evidence of implemented or tested software.

Use the disposable test database and two synthetic organizations, two branches in one organization, two distinct accounting actors and local book dates. Begin with zero balances. All four Owner reminders remain pending. First pass uses no tax, processor clearing outside cash, a single two-decimal currency and stock invoice variance treated as new information.

| Workflow | January | February |
|---|---|---|
| Funding and package | Owner contributes 2,000 to bank. Receive 900 in drawer. Earn 540, credit 40 earned and 60 unearned. Remaining advance 300, refund payable 100. Pay 30 operating expense from drawer and hand 500 to vault. | Refund 100 from drawer and deliver remaining 300. Drawer ends at 270, vault at 500. |
| Split insured service | Earn 300, charge patient 100 to card clearing and insurer 200. Receive insurer bank payment 150. | Match 97 bank and 3 fee to card clearing. Return insurer 150 via bank, approve 50 concession, receive replacement 150. |
| Stock | Receive ten at 10, use four. Stock 60 and receipt accrual 100. | Bill and pay 120. Variance 12 stock and 8 expense. Use two at 12, ending stock 48. |
| Pay and schedules | Accrue 100 fixed pay for January only plus 10% of eligible net package earnings only (50). Confirm same 50 by import. Pay 300 three-month prepaid rent and 600 equipment from bank. Expense 100 rent and 50 depreciation. | Pay 150 January liability, accrue 30 commission, release 100 rent and 50 depreciation. |

| Assertion | January | February |
|---|---:|---:|
| Net earned revenue | 800 | 250 |
| Net profit | 430 | 35 |
| Operating cash flow | 720 | −273 |
| Investing cash flow | −600 | 0 |
| Financing cash flow | 2,000 | 0 |
| Closing cash | 2,120 | 1,847 |
| Total assets | 3,080 | 2,495 |
| Liabilities | 650 | 30 |
| Equity | 2,430 | 2,465 |

Assert trial balance, every control and every published January figure after each February action. Variants:

- Receive ten at 10 and ten at 20, issue twelve. FIFO expense 140, moving average expense 180. Reconcile remaining stock 160 and 120 respectively. Transfer across branches without profit.
- Receive 100 with deposit policy pending, count drawer, classify and apply. Total cash increase stays 100. Void latest count after a real handover and recount. Safe keeps cash once. Reverse only an actual movement error.
- Test earned/unearned credits, taxable partial credit, payment correction, retain/apply/refund, appeal, credit loss, authorized responsibility transfer and unapplied insurer cash. Invoice December delivery in January, assert zero additional earned revenue.
- Race posting and close in both orders, crash after source commit and replay twice. Assert one journal, a reconciled publication or actionable pending event. Restate January, retrieve v1 then revalidate February.
- Seed opening AR 120 and liability 80 with corresponding balancing opening assets/equity, then collect 120 and earn 30. Assert unchanged totals on replay. Race first journal with currency change. Allocate 1.001 in a three-decimal book across three equal obligations (0.334, 0.334, 0.333 in stable ID order).
- Test 60/40 allocation of 100, zero-net-revenue margin shown as unavailable, Jan 16–Feb 15 inclusive prepaid coverage of 913 in a 28-day February: weights 16/31 and 15/28, releases 448 and 465 in whole units (448.00 and 465.00 for this amount).
- Attempt cross-tenant and restricted-branch reads, cached exports and source attachment downloads, dual-role self approval, support writes and Admin reopen. Check EN/AR and keyboard component states at 390 and 1366 px; no browser runs.
- Run server accounting Jest/Supertest, existing billing, encounter, cash-count, reports, migration, architecture and auth matrix suites, client RTL/Vitest and both applications' lint, typecheck and builds. Record counts and failures per project rules.
