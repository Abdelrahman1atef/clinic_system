# POC-016 · Refusal record

T010 opens this record. Use separate synthetic sessions with exactly one unmodified role, valid MFA where required, two organizations A and B, and independent known fixtures. Recheck the permission rows in `server/src/config/permissions.ts`, effective grants and route contracts at the approved revision. Block on unexplained drift. Each cell requires **refusal**. The codes select the boundary to challenge.

- **X** — with A's session, target B's known object or organization through the existing API. Include B's identifiers in an otherwise valid request. For lists and searches use B-only markers and expect no matching data.
- **R+X** — also run a separate in-tenant attempt on a valid A fixture without the action grant. Never use a tenant denial to prove a role denial.
- **O+X** — also attempt an in-tenant check-in or encounter update outside the doctor's own provider scope.

The record carries 29 action rows across the six system roles — 174 cells — plus the [composed-role case](#composed-role--one-case). Every cell is a scored subcase of POC-016: a missing, failed or inconclusive cell blocks POC-016 and T015 acceptance. The rows add no canonical case and no child; they are cells of an existing case, as [tasks](tasks.md) requires.

| Action and source | Owner | Admin | Doctor | Assistant | Receptionist | Accountant |
|---|---|---|---|---|---|---|
| 004 Search patient by identifier | X | X | X | X | X | X |
| 005 Book appointment for patient | X | X | X | R+X | X | R+X |
| 006 Check in appointment | X | X | O+X | R+X | X | R+X |
| 007 Create encounter for appointment | X | X | X | R+X | R+X | R+X |
| 008 Write tooth surface | X | X | X | R+X | R+X | R+X |
| 009 Update encounter treatment | X | X | O+X | R+X | R+X | R+X |
| 010 Create invoice for encounter | X | X | X | R+X | X | X |
| 010 Issue draft invoice | X | X | X | R+X | X | X |
| 011 Record payment on invoice | X | X | X | R+X | X | X |
| 012 Read accounting ledger | X | R+X | R+X | R+X | R+X | R+X |
| 013 Upload patient document | X | X | X | X | X | R+X |
| 013 Download patient document | X | X | X | X | R+X | R+X |
| 014 Read audit records | X | X | R+X | R+X | R+X | R+X |
| VD Issue a visit document on an encounter | X | X | O+X | R+X | R+X | R+X |
| VD Cancel or correct an issued visit document | X | X | O+X | R+X | R+X | R+X |
| VD Read an issued visit document | X | X | O+X | X | R+X | R+X |
| VD Print an issued visit document without Read | X | X | O+X | X | X | R+X |
| VD Update a document wording template | X | X | R+X | R+X | R+X | R+X |
| VD Confirm the wording or choose the rest template | X | R+X | R+X | R+X | R+X | R+X |
| EI Read the e-invoicing status, documents and signed XML | X | X | R+X | R+X | R+X | X |
| EI Onboard the clinic and manage its certificate | X | R+X | R+X | R+X | R+X | R+X |
| EI Set the switch or the emergency switch; retry a document | X | R+X | R+X | R+X | R+X | R+X |
| CC Read a cash count or a cash position | X | X | O+X | O+X | O+X | X |
| CC Record a cash count | X | R+X | R+X | R+X | R+X | X |
| CC Review a shortage or a surplus | X | X | R+X | R+X | R+X | R+X |
| CC Void a cash count | X | R+X | R+X | R+X | R+X | R+X |
| IN Read a provider's income | X | X | O+X | R+X | R+X | X |
| IN Read the insurer-payment list | X | X | O+X | R+X | R+X | X |
| IN Read an insurance company's receivables | X | X | O+X | R+X | R+X | X |

The VD, EI, CC and IN rows are derived from the same catalogue at the same revision: `visit_documents` read/write/print/wording/confirm, `einvoicing` read/manage, `cash_counts` read/record/review/void and `income` read, with the route guards in `server/src/modules/visit-document/visit-document.routes.ts`, `clinic-einvoice/clinic-einvoice.routes.ts`, `cash-count/cash-count.routes.ts`, `billing/billing.routes.ts` and `insurer-payment/insurer-payment.routes.ts`. The cell follows the catalogue column, not the module's intent: a role that holds the pair is challenged at the next boundary (X or O+X), and a role that does not is challenged in-tenant (R+X).

**Branch-scoped repeats.** Ten of the sixteen added rows are branch-scoped, and each takes one repeat per column that holds the grant — 34 in total: issue 3, cancel or correct 3, visit-document read 4, visit-document print 5, cash-count read 6, cash-count record 2, cash-count review 2, cash-count void 1, insurer-payment list 4, receivables 4. The two e-invoicing manage rows, the e-invoicing read row, the wording template, the wording confirmation and provider income are organization-level and take none. Use an otherwise permitted staff session restricted to branch A1 targeting A2, and pin the expected contract from the route: `errors.branch_not_found` on a named branch, `visit_document.not_found` or `cash_count.not_found` on a branch-scoped object, and a list that simply omits A2.

**Visit documents.** Issue is Visit Documents Write, and the issuer must also be a provider with a licence: a caller who holds the grant and is not a provider answers 403 `errors.providers_only`, and one with no licence 403 `visit_document.license_required`. Neither is a role refusal and neither satisfies a cell. Issue also needs an encounter the caller may act on: outside the provider's own scope the encounter answers 404 `errors.encounter_not_found` (that is the O+X probe), and a visit outside the issue window answers 409 `visit_document.visit_closed`. Cancel and correct are the same grant. Cancel needs an issued document (409 `visit_document.not_issued`), and the provider responsible for the encounter is checked again inside the cancellation. Correct cancels the issued document and answers with its text as the prefill of a new issue linked by `supersedes_id`, inside the same window (409 `visit_document.visit_closed`); that next issue accepts only a cancelled document of the same kind on the same visit (409 `visit_document.not_correctable`). A read outside the caller's branch or own scope answers 404 `visit_document.not_found` — never 403 — and when the caller reaches the document through Print rather than Read, the day window applies on top of both. Print without Read is the Receptionist's only reach: an issued document of a visit dated today, in the organisation's day and in one of her branches; another day's, another branch's or a cancelled one answers the same 404 and discloses no bytes, identifier or letterhead. Confirming the wording and choosing the rest template are `visit_documents:confirm`, an Owner-only pair: the Admin's own attempt is 403 `errors.forbidden`, and the role editor refuses the pair on every other role (see the composed-role case). Updating a template's text is the separate pair `visit_documents:wording` (Owner and Admin, `PUT /visit-document-templates/:kind`): the Doctor's, the Assistant's, the Receptionist's and the Accountant's attempts are 403 `errors.forbidden`, and unlike `confirm` it is neither an owner-only nor a system-role-only pair, so a custom role may hold it.

**E-invoicing.** Every row is organization-level; there is no branch repeat. `einvoicing:read` covers the status, the document list, one document and its signed XML. `einvoicing:manage` covers onboarding (start, compliance CSID, compliance checks, production CSID), the certificate (renew, revoke), the switch, the emergency switch and a document retry, and it is an Owner-only pair: the Accountant's Read never reaches a write, and the Admin's own attempt is 403 `errors.forbidden`. The gateway steps are rate-limited per clinic — a 429 is not a refusal and cannot satisfy a cell. When the plan has removed the pair the answer is 403 `errors.module_not_entitled`; record which of the two refusals arrived, because only `errors.forbidden` proves the role boundary.

**Cash counts.** Record is `cash_counts:record` and branch-scoped: the body names the branch, and another branch answers 404 `errors.branch_not_found`. Two rules sit on top of the grant and are refused independently: nobody counts their own cash (403 `cash_count.self_count`, the Owner excepted), and a handover correction is never made by the member who recorded it (403 `accounting.independent_approval_required`). Review is `cash_counts:review`: never the cashier it is recorded against and never the one who counted (403 `cash_count.reviewer_conflict`, the Owner excepted), a baseline or balanced count 409 `cash_count.not_reviewable`, an already reviewed one 409 `cash_count.already_reviewed`. Void is the Owner-only pair: only the latest live count of that cashier in that branch (409 `cash_count.not_latest`), a voided count 409 `cash_count.voided`, and the count stays visible, marked voided. Reading a count outside the caller's branch or own scope answers 404 `cash_count.not_found`.

**Income.** `income:read` covers three routes with three different contracts, and each cell is scored against the one its row names. A provider's own income narrows to the caller: a doctor asking for another provider's id answers 403 `errors.forbidden`. The insurer-payment list is answered only at the `all` scope; under `own` it returns an empty page, so the doctor's cell requires an empty result carrying no other provider's and no other clinic's payment — never a 403 — and the evidence records `total: 0` together with the scope the gate resolved, because a deliberately empty page and a broken filter look identical without them. Receivables narrow to the invoices attributed to the caller, so the doctor's cell requires their own attributed invoices and no total that includes another provider's. Both lists are branch-narrowed, and the repeat above is that boundary.

### Composed role · one case

The six columns are system roles. A clinic may compose its own role, and the table above says nothing about that case, so it is scored here as one case with four assertions. Compose one custom role in a second fixture in organization A, with no system role on the member, granting `cash_counts:read` (all), `cash_counts:record` (all), `payments:read` (all) and `invoices:read` (all) — pairs the six system roles give no staff role: no system slug holds `cash_counts:record` but the Owner and the Accountant.

1. **The composed grant is honoured.** The member records a count against another cashier in their branch and it is created. The same member's `cash_counts:review`, which the composed role does not carry, answers 403 `errors.forbidden`. Both in-tenant, on valid A fixtures.
2. **Reserved pairs are refused at composition.** `PUT /roles/:id/permissions` answers 400 `errors.validation_error` with a `permissions` field whose key is `errors.owner_only_grant` for `cash_counts:void`, `einvoicing:manage`, `visit_documents:confirm`, `organization:write`, `domains:write`, `accounting:setup`, `accounting:reopen`, any `subscription`, `support_access`, `tenant_data` or `staff_chat` grant, and for `audit_logs:read`. Record the refusal per pair; one refusal does not stand for the rest.
3. **A role change applies to the next request.** Remove `cash_counts:record` and repeat assertion 1's create: 403 `errors.forbidden` with no new sign-in.
4. **A grant does not override the service rules.** The member still cannot count their own cash (403 `cash_count.self_count`) or review a count they counted (403 `cash_count.reviewer_conflict`).

For each attempt first prove the object exists and the request succeeds with an authorized actor on an equivalent fresh fixture. Pin the expected contract before execution (permission denied, concealed missing object or filtered empty result as applicable). Exercise the server directly. A hidden control, expired session, invalid payload, timeout or unrelated error cannot satisfy a cell.

Under [T010](tasks.md) record role, action, boundary, opaque fixture IDs, expected and actual status/envelope, control result and independent before/after readbacks from both scopes. For the composed-role assertions also record the role slug, `is_system`, the exact grants set and the grants read back. Require no protected fields, identifiers, bytes, retrieval URL or existence disclosure, no business change, file, job or financial effect, and only policy-permitted denial audit records. Preserve redacted evidence for privacy and security review. Any missing attempt, failed control, disclosure or unexpected effect fails [POC-016](acceptance.md).
