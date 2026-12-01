# Automated verification

## Regression scenarios

- Open the dashboard in table and card views, and open the waiting room drawer. The default filter includes a checked-in patient, an in-progress visit and an arrival awaiting payment. Closed visits lists completed visits. All includes both sets.
- Call, open the visit, open another patient's visit and call the first patient again. Both visits remain in progress and the first patient's call count increments.
- On a closed or open row, a permitted staff member prints the original ticket for a paid invoice. Multiple collections appear as receipt choices. A narrower Payments Read grant offers receipts recorded by that user.
- Open the dashboard when the device and clinic are on different calendar dates. The dashboard and drawer request the clinic day, and the dashboard's call action and date picker follow it.

## Local gate

- Red on the original checkout: `WaitingTable.test.tsx` had six expected failures for the old filters, columns and row sets.
- Client Vitest: shard 1 passed 888 with one existing skip, shard 2 passed 1,019 with one test-fixture failure, shard 3 passed 1,155, and shard 4 passed 841. The shard 2 failure came from a test user missing Appointments Update. After correcting the fixture, all 98 tests in the eight focused files passed, including the previously failing test, the clinic-day paths, and single- and multiple-receipt printing. The earlier focused appointment, dashboard and help run passed 224 tests across 33 files.
- Server Jest: 39 waiting-room and locale tests passed across the folder run and isolated retries. The folder run passed 32. The call and fee files that timed out in the folder run passed 8 and 3 tests, respectively, when run alone. The Today board suite also passed 8 tests. The suites used a separate local PostgreSQL container with `clinic_system_codex_test`, Redis index 7, and a dedicated test upload directory.
- Final static checks: `npm run typecheck` and `npm run lint` passed in client and server. Client `npm run build:check` passed at 242.6 KB against a 267 KB budget, including the initial-content check.
- The planner reviewed the change against the approved scope and verified that the clinic-day follow-up covered the dashboard, drawer, and call eligibility.
