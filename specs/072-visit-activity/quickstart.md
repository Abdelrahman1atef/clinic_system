# Automated verification

- Run the waiting table and dashboard tests to check the shared views, role scopes, and filter count.
- Run the alert bell and staff-chat tests to check the sound cue, duplicate suppression, and unread-count update.
- Run the waiting-room, notifications, encounter, logging and billing suites against an isolated PostgreSQL database.
  Cover check-in and visit recipient routing, payment admission, and payment idempotency.

## Recorded checks

- The selected counter class regression failed before the colour fix and passed afterward.
- Client typecheck, lint, 88 targeted tests in eight files, and the bundle budget (242.8 KB / 267 KB) passed.
- Server typecheck and lint passed. Six isolated PostgreSQL suites passed (61 tests): appointment check-in and visit
  recipient routing, payment idempotency, existing notifications, encounter workflow, logging, and payment admission.
- Local Arabic browser check with a doctor account: the Cards and Table switch appeared, the table opened, and
  the selected All label and count both computed to `#08101f` before the owner adopted automated-only verification.
- Full client shards were started in the primary workspace. Additional server gate files and planner review remain. A merge-tree check also identified conflicts with feature 070 in the canonical spec and shared alert UI.
