# Feature 070 completion plan

Updated 2026-11-30 from `master` (`3f959cfb`). The feature is partially integrated. Complete the remaining engineering scope in T004b and T006, then close T008. Keep statutory sick-leave issuance out of this work until the country and counsel decision required by MVP §29 VD4/VD8.

## Starting point

- T001–T004a, T005 and T007 are marked complete in `tasks.md`.
- T004a prevents duplicate active service/tooth pairs. T004b still needs multi-tooth overlap handling and audited removal of an unbilled service.
- Feature 074 fixed the report API envelope failure. The clinic's broader report/print complaint still needs a concrete reproduction and verification; the 070 visit-document tests alone did not reproduce it.
- Reusable provider stamp/signature storage and issue-time snapshots for reports and prescriptions are not implemented.
- Egypt medical-rest recommendation work has since been implemented locally and documented separately. Keep its legal boundary intact; it does not authorize statutory sick leave.

## Delivery plan

### 1. Confirm the live gaps and constraints

- Review MVP §§9–10, 12, 17, 20, 28–29, feature 070 acceptance criteria, and the current service, billing, dental, treatment-plan, visit-document and prescription contracts.
- Exercise the review notice, medical report and detailed report with API, component and PDF generation tests. Record the entry point, permissions, visit state, API response and output for any reproduced failure. Record any original symptom the automated cases cannot reproduce.
- Confirm which existing permissions govern provider asset management, document issuance, prescription issuance and reads. Preserve organization and branch scope.

### 2. Finish T004b: spanning work and unbilled removal

- Reserve the anchor and all covered teeth against active rows for the same catalogue service in the encounter. Serialize creates and edits with the visit lock and migrate existing chart coverage into the reservation.
- Add a permission-checked removal path for an erroneous unbilled service before invoice issue. In one transaction, reconcile its procedure, tooth/chart state, treatment-plan linkage and draft totals according to existing domain rules; record an audit event with actor and before/after context.
- Give eligible users a distinct **Remove** action in the visit service table. Use the invoice lock shared with issue and check for prior issuance before changing the draft. Test removal racing invoice issue and verify both final states.
- Refuse removal when the work has been issued, settled, or otherwise entered the existing invoice settlement workflow. Do not bypass cancellation, refund or credit-note rules.
- Add regression coverage for overlap on create and edit, disjoint teeth, concurrent writes, authorized and refused removal, audit data, and reconciliation of linked records.

### 3. Finish T006: diagnose document output and add provider assets

- Reproduce each reported document path and fix only the identified failures, including the review-notice follow-up date behavior and the medical/detailed report print or PDF path. Verify both visit and patient-history entry points where supported.
- Add provider-owned stamp and signature assets through the existing private storage/security patterns. Enforce provider identity, organization scope, permission checks, file validation/limits, and audited create/replace/delete actions.
- Allow an authorized provider to select saved assets at report and prescription issue. Copy the selected asset bytes or immutable storage reference plus identifying metadata into the issued document snapshot so later edits/deletion cannot alter historical reprints.
- Carry the saved version through the authorized download and print paths. Verify existing documents with no asset snapshot still render and that a correction takes the assets selected for its own issuance.
- Keep drafts/live documents distinct from issued records. Add tests for authorization and tenant isolation, replacement/deletion, issue-time snapshot immutability, reprint parity, and bilingual output. Do not expose private asset URLs or broaden patient document access.

### 4. Complete T008: qualification, gates and handoff

- Display an explicit historical-coverage qualification wherever only clinic-day precision is available; keep the original recorded/effective dates and calculation unchanged.
- Run the affected focused tests first, then the remaining client shards and touched server suites using only the disposable `clinic_w0_pg` database on port 5434. Never use the owner's database on 5433.
- Run client and server typecheck/lint and the client bundle gate. Review migration safety and tenant isolation if schema/storage metadata changes.
- Verify the acceptance scenarios in Arabic and English: spanning services, pre-issue removal, invoice settlement protection, review/medical/detailed report outputs, provider asset permissions and immutable reprints, and qualified historical coverage.
- Update `tasks.md`, `quickstart.md`, MVP/phase documentation if behavior changes, and the Claude queue with exact commands/results. Move the queue entry to done only after all engineering tasks and required gates pass; include the finishing commit.
- Submit the money and patient document changes for the review recorded in the current project plan before integration.

## Completion criteria

- T004b, T006 and T008 are checked only after implementation and automated coverage pass.
- Issued or settled financial records retain existing settlement controls; audits explain permitted removals.
- Provider assets are private, scoped and permission-enforced; issued reports and prescriptions reproduce their issue-time assets.
- The documented report/print issue has a reproducible regression test and both language paths pass.
- The historical coverage qualification is visible and tested.
- Statutory sick leave remains governed by VD4/VD8 and is not part of the completion claim.

## Constitution check

Use existing organization-scoped permissions, audit middleware and private storage. Any schema change requires a recorded Prisma migration and tenant-isolation review. Preserve settlement workflows and immutable issued records. Keep all new user-facing strings bilingual. Test concurrency at the service boundary and run the affected workspace gates before integration.
