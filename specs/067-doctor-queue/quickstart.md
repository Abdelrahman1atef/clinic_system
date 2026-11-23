# Verification — 067 Doctor queue and second arrival

**Status** verified 2026-11-23 (automated). Not checked in a browser: the owner's development servers hold the ports and
run on the owner's clinic data.

| Gate | Result |
|---|---|
| Server typecheck / lint | 0 errors / 0 errors |
| Server Jest (one file per process, disposable `clinic_w0_pg`, Redis 7) | 106 files that check patients in (appointments, waiting-room, encounters, cycle, intake, follow-ups, billing / reports / rbac / audit / branches / architecture files with check-ins, treatment-plans, workspace, cli demo) — 3,811 of 3,819 passed. The 8 failures were three files that check one patient in several times on purpose (`appointments/transitions`, `encounters/create`, `encounters/workflow`): they now confirm those repeat arrivals and pass (11, 11, 9). New `appointments/second-arrival` 4 of 4 (red first: 2 failed before the rule). |
| Client typecheck / lint | 0 errors / 0 errors (no new warnings) |
| Client Vitest, four shards | 411 files. Memory-starved runs (Android Studio open) timed out or crashed workers; every failed file was rerun alone and passed. Shard 3 rerun whole: 103 files, 1,152 tests. Real fixes: `checkIn(id)` is called without options unless confirming; five dashboard card tests render as the desk (a doctor now gets the simple list). New `DoctorQueue.067` (7 tests) and a dashboard test for the doctor's list pass. |
| Bundle | 234.9 KB of 267 KB |
