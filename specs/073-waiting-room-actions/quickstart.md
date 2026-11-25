# Automated verification

## Regression scenarios

- Open the dashboard in table and card views, and open the waiting room drawer. The default filter includes a checked-in patient, an in-progress visit and an arrival awaiting payment. Closed visits lists completed visits. All includes both sets.
- Call, open the visit, open another patient's visit and call the first patient again. Both visits remain in progress and the first patient's call count increments.
- On a closed or open row, a permitted staff member prints the original ticket for a paid invoice. Multiple collections appear as receipt choices. A narrower Payments Read grant offers receipts recorded by that user.

## Local gate

- Red on the original checkout: `WaitingTable.test.tsx` had six expected failures for the old filters, columns and row sets.
- Focused client run: 33 files, 224 tests passed, including the queue drawer, both dashboard views, receipt selection, role gating and help locales.
- The server suites use an isolated local PostgreSQL container with `clinic_system_codex_test`, Redis index 7, and a dedicated test upload directory. The first waiting-room run passed the two-patient recall scenario. The ticket suite reported a setup hook timeout under concurrent static checks, and the Arabic term guard caught wording that was then corrected.
