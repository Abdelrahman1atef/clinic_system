# Feature 070 verification

The feature branch is partial. See tasks.md for the remaining implementation.

## Automated acceptance scenarios

1. At reception, call an arrived patient and open the visit. Confirm the ticket, patient record number, visit timestamp and the user who actually opened the visit. Before opening, the visit column shows the scheduled slot and the opener reads Not started. After opening, it shows the actual start and the recorded staff member. The arrival column always refers to reception check-in. Check a past board after a coverage change.
2. In the visit, focus signs and then diagnosis. Verify the full catalogue follows the focused field. Open Visits and check the scoped statement above the history.
3. Add a service to two distinct teeth. Repeat one of the teeth from two clients. One conflicting request returns 409. Editing another service onto that tooth also returns 409.
4. Use an issued invoice with partial collection. Verify the patient warning, latest collector, issued timestamp and the latest original collection ticket from the list. Earlier tickets remain in invoice detail.
5. Send a staff message while the recipient is in another clinic screen. The focused tab shows the alert, plays the quiet sound after interaction and opens the thread. The sidebar counts unread messages across conversations and refreshes when a conversation is read. Repeat after muting chat.
6. Exercise the document entry points with component tests, validate role and visit-state outcomes with API tests, and build the English and Arabic PDFs from fixtures. Review notices require a follow-up date. Medical reports require the existing issuance and licence checks.

## Checks run

- Focused Vitest suites passed: 53 diagnosis and suggestions tests, 50 waiting/invoice list/alerts/visit-document interface tests, 46 visit invoice/pre-visit/history/document link tests, and 40 visit invoice and service table tests. Some suites were rerun. jsdom reported mocked-environment network diagnostics.
- Server procedures integration: new test initially received 201 for both duplicate writes. The isolated rerun passed 9 of 9, including the concurrent case and a conflicting edit. An earlier rerun timed out in the existing setup hook.
- Server invoice read scope (2), visit documents (14) and preferences (12) integration tests passed. The document tests exercise the API rather than the browser print dialog.
- Client and server typechecks and lint passed. Existing lint warnings were emitted.
- Waiting-room integration passed 5 tests, including the distinct check-in and visit opening actors.
- Client build:check passed. The first download is 240.8 KB gzip against the 267 KB budget.
- Full workspace test suites remain outstanding. Use automated verification for the remaining work.

## Waiting and chat follow-up

The booked-time regression failed against the original date formatter and passed after the formatter was corrected. All 22 targeted WaitingTable, sidebar and staff chat tests passed. Client typecheck, lint and build:check passed. The first download is 241.4 KB gzip against the 267 KB budget.

The local browser showed the open visit's Add procedure dialog with two teeth and a quantity of two. The signed-in provider can send a bill to reception. Collection still needs a session with the reception or cashier permissions.

## Decisions and pending work

The existing discount file type represents company discount agreements. Historical file type follows the available effective-date coverage records, whose resolution is one clinic day. The list records the latest completed collection and prints its original payment ticket. A never-paid invoice has no collection ticket.

The working copy now includes audited service removal before issue and private provider images copied at issue. Review notice and medical report export paths have automated coverage. The original live print symptom has not been independently reproduced. Statutory sick leave remains under VD4 and VD8.

## Completion work resumed on 2026-11-30

- The server reserves the anchor tooth and covered teeth for a catalogue service within the visit write transaction. The migration copies coverage from existing chart entries. The regression covers concurrent overlap, an overlapping edit, a single tooth within a span, and reactivation after another row claims the tooth.
- Waiting and visit history explain that historical coverage uses the clinic date. The waiting table regression checks Arabic and English.
- Server: `npm test -- tests/encounters/procedures.test.ts tests/encounters/procedure-quantity.test.ts tests/visit-documents` passed 38 tests across four suites after all migrations applied to a fresh disposable database on port 5434.
- Client: `npx vitest run --maxWorkers=1 src/test/components/appointments/WaitingTable.test.tsx src/test/components/encounters/PatientVisitHistory.test.tsx src/test/components/visit-documents src/test/reports/ReviewNoticeReport.test.tsx src/test/reports/MedicalReportReport.test.tsx src/test/reports/DetailedReport.test.tsx` passed 114 tests across 13 files. The document results cover the automated paths represented by these fixtures.
- The migration safety script passed for `20261130150000_procedure_covered_teeth`.

## Verification of removal and provider assets

- The initial server run passed 75 tests across six suites. The expanded run passed 101 of 102, including invoice issue racing removal and treatment plan reconciliation. The failure identified missing tenant lifecycle classification for the reusable assets. The fix keeps reusable images out of clinic exports and deletes them with the tenant. Issued copies follow the documents.
- The focused client run passed 284 of 285. The remaining My Income test used an outdated date filter and ambiguous text selectors. It now checks the current Today filter and targets the service table cells.
- Client and server typecheck and lint passed during implementation. The client bundle gate passed at 248.6 KB gzip against the 267 KB budget. Migration safety passed for all three 070 migrations, which were applied on the disposable PostgreSQL server.
- The tenant lifecycle classification passed after the fix. The RLS contract run passed all but its pooled connection case, which requires the disposable database URL to include a query string (use `?schema=public`). It appends its own parameter with `&`. Rerun that case after the current client run.
- The corrected client rerun passed 24 tests across My Income, medical reports and My profile. The four full client shards are running sequentially. Planner review remains open.
