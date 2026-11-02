# Feature 058 — Additional cost approval

**Branch**: `058-additional-cost-approval` · **Lane**: 3 (H1 §11/§12/§20 — a new permission resource; H4 billing eligibility;
H6 audit) · **Status: APPROVED by the owner 2026-10-30 ("all three specs approved"), including its "Decided by the planner" list**. Order: 054 → 056 → 057 → **058**
(needs 056's sessions and 057's agreement versions).

**Source**: `docs/feedback/2026-10-30-treatment-sessions-followup-billing.md` (§4.3, §7, §9.3 AdditionalCostApproval, §10
TR-008, AU-001, §11, §13.3, §13.6) and the owner's decisions of 2026-10-30 (#4, #5, #8, #9 and the note).

## Owner decisions that bind this spec (2026-10-30, verbatim)

| # | Decision |
|---|---|
| 4 | «الجلسة الإضافية دون تكلفة تحتاج السبب الطبي فقط، دون Financial Approval.» (→ 056 FR-001, not this feature) |
| 5 | «تسجيل موافقة المريض داخل النظام مع اسم المسجل والتاريخ والوقت، مع إمكانية إرفاق مستند موقع.» |
| 8 | «Owner وAccountant يملكان Financial Approval. Admin: لا افتراضيًا، ويمكن منحه الصلاحية صراحةً من خلال RBAC. الطبيب والاستقبال ممنوعان.» |
| 9 | «Doctor وReceptionist وOwner يمكنهم تسجيل موافقة المريض.» |
| note | «الموافقة الطبية، وموافقة المريض، والاعتماد المالي تظل ثلاثة أحداث منفصلة. ولا يجوز اعتبار تسجيل موظف لموافقة المريض دليلًا على أنه هو صاحب الموافقة.» |

## User stories

- **US1 (P1) — the doctor asks.** On an Accepted / In-progress plan the doctor adds an *additional cost*: what (an extra
  session, an extra procedure — optionally a service and a tooth — or other), the **medical reason**, the proposed amount.
  It is *Pending patient consent*. Nothing is billable.
- **US2 (P1) — the patient agrees, someone records it.** The doctor, the receptionist or the Owner records the patient's
  consent: who consented (*the patient* or *a guardian* + name), how (in person / phone / signed paper), optionally the signed
  document (Documents, category consent). The record names **who recorded it and when** — never as the consenter (note).
  Or records that the patient **declined** → *Rejected*. Then *Pending financial approval*.
- **US3 (P1) — finance approves.** The Owner or the Accountant (Admin only if granted) approves or rejects with a note. On
  approval the cost becomes billable (US5). The approvers get a bell notice when a request waits for them; the doctor when it
  is decided.
- **US4 (P1) — emergency work first.** The doctor may record the extra work in a visit before the cost is approved (document
  §7.5): the procedure is linked to the request and stays **not billable yet** — left off the visit invoice — until approval;
  on rejection it stays recorded clinically and is never billed by this request.
- **US5 (P1) — billing after approval.** Per-session plan → the approval adds a planned procedure to the plan at the approved
  amount (marked *additional cost*), billable by §12 rule 21 / the visit. Fixed-price plan (057) → the approval writes
  agreement version n+1 with `agreed_total += amount` (reason = the request), billable through the plan invoice.
- **US6 (P2)** The doctor may **withdraw** a request not yet approved; a request not decided within **30 days** of its
  consent expires (*Expired*); changing the amount after consent is not possible — withdraw and ask again (AP-008).

## Functional requirements

- **FR-001** Table `additional_cost_requests` (forced RLS, tenant-tables **KEEP**, exported): `id`, `treatment_plan_id`,
  `encounter_id` (optional — the visit it was raised in), `kind` `extra_session` | `extra_procedure` | `other`,
  `service_id`, `tooth_number`, `description`, `clinical_reason` (3–1000), `proposed_amount` (numeric(13,3), > 0, currency
  digits), `currency` (snapshot), `status`, `requested_by`, `requested_at`;
  consent: `consent_outcome` `agreed` | `declined`, `consent_given_by` `patient` | `guardian`, `consent_giver_name` (guardian),
  `consent_method` `in_person` | `phone` | `signed_document`, `consent_document_id`, `consent_recorded_by`,
  `consent_recorded_at`; finance: `financial_decision` `approved` | `rejected`, `financial_note`, `decided_by`,
  `decided_at`; `withdrawn_by/_at`, `expires_at` (consent + 30 days), `planned_procedure_id` / `plan_agreement_id` (what the
  approval created). `procedures.additional_cost_request_id` (nullable FK — US4).
- **FR-002 States** (compare-and-set on every transition): `pending_patient_consent` → (`agreed`) `pending_financial_approval`
  | (`declined`) `rejected`; `pending_financial_approval` → `approved` | `rejected` | `expired` (job); `pending_*` →
  `withdrawn` (the requester or Owner). `approved`, `rejected`, `withdrawn`, `expired` are final. Order is fixed: consent
  before finance (document §7.3).
- **FR-003 Permissions** — new §20 resource `additional_costs` (module `core.treatment_plans`):
  `request` — Doctor (own plans), Owner, Admin; `record_consent` — Doctor (own plans), Receptionist, Owner (#9; Admin **not**
  by default); `approve` — Owner, Accountant (#8; Admin **not** by default — the Owner may grant it to the Admin role or a
  custom role in the role editor; the system Doctor and Receptionist roles never have it and the role editor refuses to add it
  to them); `read` — every holder of Treatment Plans Read. A doctor who is also the Owner (one-person
  clinic) holds both `request` and `approve` through the Owner role — allowed, and the audit shows the same person did both.
  Migration data step: grants per organisation (pattern: `server/tests/migrations/reception-money-grants.test.ts`).
- **FR-004 Endpoints**: `GET/POST /treatment-plans/:id/additional-costs`; `GET /additional-costs?status=` (the approvers'
  queue, branch-scoped); `POST /additional-costs/:id/consent` `{ outcome, given_by, giver_name?, method, document_id? }`;
  `POST /additional-costs/:id/decision` `{ decision, note }`; `POST /additional-costs/:id/withdraw`. Validators, responses via
  `utils/response.ts`, every transition self-audited (AU-001) with the actor; 409 on a stale state (AP-009: a repeated
  decision never creates a second planned procedure / agreement version).
- **FR-005 Billing eligibility** (TR-008): no invoice line may come from an unapproved request — `encounterLines` leaves out
  procedures with `additional_cost_request_id` whose request is not `approved` (and those of `rejected` / `withdrawn` /
  `expired` for good); plan invoices bill the planned procedure created on approval like any other item (per session) or the
  new agreement total (fixed). The approval's write (planned procedure or agreement version) is in the same transaction as the
  state change.
- **FR-006 Expiry job**: the daily lifecycle / trials tick (pick the existing daily job that runs per organisation) moves
  `pending_financial_approval` past `expires_at` to `expired` and tells the requester.
- **FR-007 Client**: plan page *Additional costs* card (list with state chips; *Request additional cost* — doctor;
  *Record consent* — doctor / desk / Owner, with the document upload; *Approve / Reject* — approvers; *Withdraw*); an approvers'
  page *Pending approvals* (Billing nav, behind `additional_costs:approve`) and the bell notices; the visit page shows a
  *Pending approval* note on a procedure linked to an undecided request; the role editor lists the three actions; every string
  en + ar; help topic `additional_costs`.
- **FR-008 Migration** `<ts>_additional_cost_approval` (enums, table, `procedures.additional_cost_request_id`, permission pairs
  + per-organisation grants, rollback file, replay test).

## Success criteria (from the document's AP-001–AP-009)

- **SC-001** Consent only → not billable; finance approval without consent → impossible (409, state); both → billable once.
- **SC-002** A Doctor or Receptionist calling `/decision` → 403; Admin → 403 until a role grants `approve`.
- **SC-003** The consent record names the recorder and the consenter separately; the signed document opens from the request.
- **SC-004** Emergency procedure recorded before approval is absent from the visit invoice; after approval it is billed once;
  after rejection never.
- **SC-005** Repeating an approval (double click, retry) creates one planned procedure / one agreement version.

## Decided by the planner — please confirm at review

1. Approval **expires 30 days** after consent if finance has not decided.
2. Consent methods: in person, phone, signed document (signed document optional upload in every case).
3. A patient's **refusal** recorded by the desk ends the request (*Rejected*), no finance step.
4. The Owner who is also the doctor may request and approve (one-person clinics); the audit shows both.
5. Admin can **request** (like the doctor) but neither records consent nor approves by default.

## Out of scope

Insurance pre-approval (document §14); electronic signature on screen (later); changing an approved amount (ask again).
