# Feature 078 release verification evidence

Updated 2026-12-07. This is development verification only; it is not production deployment approval.

## Environment and migration checks

- Automated database tests used only `clinic_078_accounting_wt_test` on PostgreSQL loopback port 5434. Jest printed and validated this database identity before migrations and resets. The isolated Redis test service used loopback port 6381.
- Existing isolated test database: 163 migrations found; no pending migrations. The existing-schema upgrade rehearsal from the target baseline applied migrations through 163 and preserved its synthetic organization and branch records.
- Final-review fresh database `clinic_078_accounting_finalfresh_test`: all 163 recorded migrations applied successfully; the migration architecture suite passed 4/4.
- Final-review established database `clinic_078_accounting_wt_test`: connected at `localhost:5434`, identified by the guarded harness, confirmed all 163 migrations applied and no pending migrations; the migration architecture suite passed 4/4.
- The historical incident database `clinic_system_test` was not accessed or modified during this verification.

## Financial and server regression

All 16 accounting test files passed in resource-bounded batches (57 tests total):

- `allocations.test.ts`, `costs.test.ts`, `events.test.ts`, `journal-math.test.ts`: 4 suites, 13 tests.
- `bank-reconciliation.integration.test.ts`, `cash-disbursements.test.ts`, `reconciliation.test.ts`, `recovery.test.ts`: 4 suites, 10 tests.
- `openings.test.ts`, `payroll.test.ts`, `posting.test.ts`, `revenue.test.ts`: 4 suites, 18 tests.
- `month-close.test.ts`, `cost-allocations.test.ts`: 2 suites, 12 tests.
- `supplier-stock.test.ts`: 1 suite, 2 tests.
- `schedules.test.ts`: 1 suite, 2 tests.

The full two-month journal-backed rehearsal asserts the independent `quickstart.md` balances. January: net earned revenue 800, expenses 370, profit 430, operating/investing/financing cash flows 720/-600/2,000, closing cash 2,120, assets 3,080, liabilities 650 and equity 2,430. February: net earned revenue 250, expenses 215, profit 35, operating/investing/financing cash flows -273/0/0, closing cash 1,847, assets 2,495, liabilities 30 and equity 2,465. The test also asserts posted journal/control-account totals, period boundaries and branch transfer treatment. Final-review focused post-merge regression passed 52/52 across six suites: revenue posting, recovery, the two-month close rehearsal, insurer adjudications, patient credit applications and payments.

Security suites passed on the isolated database:

- `parent-tenant.test.ts`: 15/15, including database parent guards, cross-tenant write denials and organization-scoped composite foreign keys.
- `architecture/rls.test.ts`, `architecture/tenant-scope.test.ts`, `rbac/accounting-grants.test.ts`: 3 suites, 10/10.
- `support-sessions/read-only.test.ts` filtered to accounting restrictions: 1 matching test passed; 80 unrelated tests were skipped by the filter.
- `rbac/matrix.test.ts`, `architecture/auth-matrix.test.ts`: 2 suites, 2,646/2,646 after updating the Admin default-grant count and asserting that accounting and payroll grants are not assigned to Admin by default.
- Report integration checks in `month-close.test.ts` and `cost-allocations.test.ts` verify branch restrictions and separate CSV export permissions.

## Client and build checks

- Seven accounting workspace component suites passed 22/22; the reports workspace passed 7/7 after the added responsive layout and keyboard-disclosure assertions.
- Representative existing client regression files passed: dental chart 39/39 and appointments 47/47.
- Client typecheck and production build passed. Vite reported existing bundle-size and mixed dynamic-import warnings.
- Server typecheck and production build passed; locale assets copied into `dist`.

## T025 full client regression and release evidence · 2026-12-07

The earlier broad Vitest run exposed test harness issues: missing API mocks fell through to jsdom XHR, where the client retry policy generated repeated network errors; a document-download anchor also triggered jsdom's unsupported navigation diagnostic. The shared test adapter now answers only explicit shell fixtures and fails unrecognized calls immediately, while affected suites mock business APIs. The download test intercepts the anchor click and asserts the click without invoking unsupported navigation. Existing test cleanup closes test BroadcastChannels and resets request/cache state. This removed retry-driven request delays and the jsdom navigation error without suppressing failures or skipping tests.

The complete client regression was rerun sequentially in four one-worker shards, with `NODE_OPTIONS=--max-old-space-size=768` and Vitest `--pool=vmThreads`; no suites were skipped:

| Shard | Test files | Tests passed | Pending | Failed |
|---|---:|---:|---:|---:|
| 1/4 | 107 | 917 | 1 | 0 |
| 2/4 | 107 | 1,036 | 0 | 0 |
| 3/4 | 107 | 1,189 | 0 | 0 |
| 4/4 | 106 | 865 | 0 | 0 |
| **Total** | **427** | **4,007** | **1** | **0** |

Commands (run from `client/`):

```powershell
$env:NODE_OPTIONS='--max-old-space-size=768'
npx vitest run --maxWorkers=1 --pool=vmThreads --shard=1/4 --reporter=dot
npx vitest run --maxWorkers=1 --pool=vmThreads --shard=2/4 --reporter=dot
npx vitest run --maxWorkers=1 --pool=vmThreads --shard=3/4 --reporter=dot
npx vitest run --maxWorkers=1 --pool=vmThreads --shard=4/4 --reporter=dot
npm run typecheck
npm run build:check
npm test -- --run src/test/components/appointments/BookAppointmentDialog.connection.test.tsx src/test/components/reports/AppointmentsTab.test.tsx src/test/pages/Appointments.test.tsx --maxWorkers=1 --pool=vmThreads
git diff --check
```

Final-review rerun: all four sequential shards exited 0; all 427 test files passed; 4,007 passed, 1 pre-existing pending, 0 failed. Shard logs: `%TEMP%/feature078-client-shard1-postfix.log` (917 passed, 1 pending), `%TEMP%/feature078-client-shard2-postfix.log` (1,036 passed), `%TEMP%/feature078-client-shard3-postfix.log` (1,189 passed), and `%TEMP%/feature078-client-shard4-final.log` (865 passed). The affected focused suite passed 40/40 after the final access, locale, and dialog-test corrections. Client typecheck and production build passed; Vite emitted its existing large-chunk and mixed static/dynamic import warnings. The suite reports no remaining jsdom request or navigation errors. Sequential single-worker shards completed successfully.

The one pending assertion is `client/src/test/reports/arabic-shaping.test.tsx`'s Cairo/react-pdf ligature test, which is explicitly skipped under jsdom because its renderer requires real canvas/font shaping; the same file's environment fallback test passes. It belongs to Feature 021 PDF rendering, not the Feature 078 accounting workspaces, and does not affect the accounting test gate. The change to detect jsdom explicitly avoids attempting the unsupported renderer in jsdom; no accounting test is pending.

Final review corrections: restored authorization-based tab filtering in the unified clinical-content workspace, returned its navigation entry to the permission-aware model, replaced a raw native button in the roles editor with the shared design-system button, added complete English/Arabic plural forms for enabled-permission counts, and updated tests to follow the current modal and combobox interactions. Full client regression passed after these corrections.

Final review also removed the fixed `TEST_DB_ROLE_PASSWORD=clinic_test` from committed `server/.env.test`. The harness now requires an ephemeral caller-provided password and preserves it across dotenv loading. Focused isolated verification after this correction passed `tests/setup/isolation.test.ts` 5/5, using only `clinic_078_accounting_wt_test` on loopback port 5434; the database guard confirmed identity and applied migration history was already current. The one-run password was generated in the shell and was not printed or committed.

The current target roadmap also labels the pending bilingual dental-service catalog as Feature 078, while the approved spec directory and this completed branch assign Feature 078 to clinic accounting. To preserve the dental backlog without retaining a duplicate ID, `phases.md` leaves it as a planned Phase 26 item with its ID pending, preserves Phase 27, and records accounting as the completed Feature 078 workstream. No dental requirements were removed or renumbered.

Server accounting suites, authorization/tenant checks, database migration verification, server build/typecheck and the two-month rehearsal remain as recorded above; they were not rerun because these final T025 changes were client-test harness/UI and documentation changes only. T025 is complete and development implementation verification is 25/25 tasks.

No browser walkthrough or manual accessibility verification is claimed. Automated component/layout and keyboard assertions passed under T024. Hostinger VPS deployment, live worker restart verification, production backup/restore drill, live health monitoring and production credentials remain release-stage operations; production deployment is not yet approved by this evidence.
