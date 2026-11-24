# Verify waiting room and staff activity

1. Start in the same development clinic and branch with a receptionist and the assigned doctor. Sign in using two browser profiles and interact with each app tab once.
2. On both dashboards, compare the Table / Cards selector and the status filters. Select All and verify the count matches the label colour. The doctor should only see the appointments they can read.
3. From reception, check in a patient assigned to the doctor. In the doctor's focused tab, wait for the notification poll and listen for one quiet cue. Open the bell and verify the check-in and patient.
4. Record the patient's payment at reception and open or close the visit as the doctor. Check for the corresponding event in the other user's bell. Users outside the branch or unrelated providers should receive no notice.
5. Send a staff chat message. The recipient's sidebar shows the unread count and the recipient hears a cue. Open and read that conversation to clear its unread count. Check the preference in the user menu.
6. Use two different records and both 390 px and 1366 px viewports.

## Recorded checks

- The selected counter class regression failed before the colour fix and passed afterward.
- Client typecheck, lint, 88 targeted tests in eight files, and the bundle budget (242.8 KB / 267 KB) passed.
- Server typecheck and lint passed. Six isolated PostgreSQL suites passed (61 tests): appointment check-in and visit
  recipient routing, payment idempotency, existing notifications, encounter workflow, logging, and payment admission.
- Local Arabic browser check with a doctor account: the Cards and Table switch appeared, the table opened, and
  the selected All label and count both computed to `#08101f`. Live audio and the two-user 390/1366 walk remain.
- Full client shards were started in the primary workspace. Additional server gate files and planner review remain. A merge-tree check also identified conflicts with feature 070 in the canonical spec and shared alert UI.
