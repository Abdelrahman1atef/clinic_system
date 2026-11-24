# Feature 070 verification

The feature branch is partial. See tasks.md for the remaining implementation.

## Walk

1. At reception, call an arrived patient and open the visit. Confirm the ticket, patient record number, visit timestamp and the user who actually opened the visit. Before opening, the visit column shows the scheduled slot and the opener reads Not started. After opening, it shows the actual start and the recorded staff member. The arrival column always refers to reception check-in. Check a past board after a coverage change.
2. In the visit, focus signs and then diagnosis. Verify the full catalogue follows the focused field. Open Visits and check the scoped statement above the history.
3. Add a service to two distinct teeth. Repeat one of the teeth from two clients. One conflicting request returns 409. Editing another service onto that tooth also returns 409.
4. Use an issued invoice with partial collection. Verify the patient warning, latest collector, issued timestamp and the latest original collection ticket from the list. Earlier tickets remain in invoice detail.
5. Send a staff message while the recipient is in another clinic screen. The focused tab shows the alert, plays the quiet sound after interaction and opens the thread. The sidebar counts unread messages across conversations and refreshes when a conversation is read. Repeat after muting chat.
6. Reproduce the reported issue with the actual browser, print target, account, visit status and error. Review notices require a follow-up date. Medical reports require the existing issuance and licence checks.

## Checks run

- Focused Vitest suites passed: 53 diagnosis and suggestions tests, 50 waiting/invoice list/alerts/visit-document interface tests, 46 visit invoice/pre-visit/history/document link tests, and 40 visit invoice and service table tests. Some suites were rerun. jsdom reported mocked-environment network diagnostics.
- Server procedures integration: new test initially received 201 for both duplicate writes. The isolated rerun passed 9 of 9, including the concurrent case and a conflicting edit. An earlier rerun timed out in the existing setup hook.
- Server invoice read scope (2), visit documents (14) and preferences (12) integration tests passed. The document tests exercise the API rather than the browser print dialog.
- Client and server typechecks and lint passed. Existing lint warnings were emitted.
- Waiting-room integration passed 5 tests, including the distinct check-in and visit opening actors.
- Client build:check passed. The first download is 240.8 KB gzip against the 267 KB budget.
- Browser and full workspace test suites remain outstanding.

## Waiting and chat follow-up

The booked-time regression failed against the original date formatter and passed after the formatter was corrected. All 22 targeted WaitingTable, sidebar and staff chat tests passed. Client typecheck, lint and build:check passed. The first download is 241.4 KB gzip against the 267 KB budget.

The local browser showed the open visit's Add procedure dialog with two teeth and a quantity of two. The signed-in provider can send a bill to reception. Collection still needs a session with the reception or cashier permissions.

## Decisions and pending work

The existing discount file type represents company discount agreements. Historical file type follows the available effective-date coverage records, whose resolution is one clinic day. The list records the latest completed collection and prints its original payment ticket. A never-paid invoice has no collection ticket.

Pending: service removal before issue with an audit trail, spanning-work overlap, actual review notice and medical report reproduction, provider stamp/signature snapshots and the full gate. Sick leave remains under VD4 and VD8, awaiting the country and counsel decision.
