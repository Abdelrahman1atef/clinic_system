# Automated verification

- Run encounter finding and procedure route suites using the isolated test database, Redis database and uploads directory described in AGENTS.md.
- Run client encounter and service-table component tests, client and server typecheck and lint, the four client shards, and the client bundle gate.
- Verify migration safety and the required architecture suites when an additive migration is introduced.

## Results

- Red to green: the original concurrent finding writes both returned 201 before the change. The final regression checks that concurrent requests using different teeth yield one finding and a 409, and that the clinician can extend the saved record. The procedure progress test initially received no progress value. It now verifies persistence and denies staff other than the assigned doctor.
- The eight focused server suites passed independently on an isolated PostgreSQL database with the final migration, 69 tests total. The first combined encounter run exhausted the 3 GiB Jest heap.
- The full server encounter, migration, and required migration architecture suites passed with one worker recycled between suites, 325 tests across 57 files.
- Client component checks covered the numbered table, scoped collection details, progress control, chart suggestions, and clinical layout. The allergy test confirmed that a versioned patient write preserves the visit's draft.
- The four client shards passed 3,912 tests across 418 files, with one existing skip. Shard 3 used Vitest's VM worker pool. Shard 4 passed with the default pool after the VM pool failed the development clock tests on `window.location`.
- The final rerun of the finding and encounter client suites passed 84 tests after the catalogue identity fix.
- Compiled CSS selects one column at 390 px and the requested three, three and two columns at 1366 px. The final bundle check reported 243.0 KB gzip against a 267 KB budget.
- Client and server type checks and lint passed. Migration safety and local API readiness passed. The development database was verified against the final checksum after restoring the unrelated changes from the first generated migration.
