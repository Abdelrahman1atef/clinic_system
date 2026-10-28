# Feature Specification: Branch Access (audit Wave 2 — TEN-02)

**Feature Branch**: `047-branch-access` (from `046-reception-visit-decisions`; merges after 046)

**Created**: 2026-10-27

**Status**: Spec (AGENTS.md Lane 3 — H1 spec amendment, H2 access control, H3 tenancy, H5 migration). Owner decisions of
2026-10-27 (two rounds of questions in the session; `memory` *Wave 2 owner decisions*).

**Input**: `docs/audits/2026-10-25-production-readiness/08-findings-register.md` **TEN-02** — inside one clinic, branches are
not an access boundary (`branch.service.ts` `branchInScope` accepts any branch of the organisation); MVP §6 rule 4 *"granted
access to other branches (future)"*. Code map: `specs/047-branch-access/research.md` (to be written from the session's map).

## Owner decisions (2026-10-27)

1. Staff are limited to the branches they are assigned to.
2. A person may be assigned to **several branches** (one is their default) and switches between them in the header.
3. **Patient files stay clinic-wide**: inside a patient's file a branch-limited person sees **everything from every branch**
   (visits, findings, chart, documents, appointments, invoices, payments). Only the **work lists** are branch-limited — the
   calendar, the waiting room / Today board, the billing lists (invoices, payments, insurer receivables, cash summary,
   visits to invoice), the follow-ups, the message log, the treatment-plan list, the waitlist, the reports and dashboards.
4. The **Owner, Admin and Accountant** see every branch.

## User Stories

### US1 — A receptionist works in her branch only (P1)
A receptionist of the north branch opens the calendar, the waiting room, the invoices and the waitlist: she sees the north
branch's, never the main branch's. Asking for the main branch (an address with `branch_id`, a bookmarked link) answers
"branch not found" (404), as for another clinic's branch today.

### US2 — A doctor working in two branches switches between them (P1)
A doctor assigned to the main branch (default) and the north branch sees a branch switcher in the header; choosing *North*
shows the north calendar, waiting room and follow-ups; the choice is remembered (her preference) and sent with every
request. Booking, check-in and visits she starts happen in the active branch.

### US3 — The patient file is whole (P1)
A patient seen in both branches: the north receptionist opens the file and sees every appointment, visit, document, invoice
and payment of both branches (read). She **acts** only in her branches: she cannot check in, cancel, edit or invoice a
main-branch appointment or visit (404 for the action — "not one of yours"), but she can book the patient into the north
branch.

### US4 — Owner, Admin and Accountant see everything (P1)
They keep today's behaviour: every branch in every list (their switcher offers *All branches* where a list can show all,
and each branch); reports and dashboards per branch or all.

### US5 — The admin assigns branches (P1)
Admin → Users: each person has a *Branches* list (at least one) and a *Default branch*; a person whose branches change is
signed out of nothing, but their next request uses the new list (read per request, like permissions).

## Requirements

- **FR-001** Table `user_branches` (`user_id`, `branch_id`, `organization_id`, `created_at`; unique pair; forced RLS) —
  the branches a member works in. `users.branch_id` stays the **default** branch and is always one of them. Migration backfills
  one row per user from `users.branch_id`.
- **FR-002** Permission `branches:access_all` (new action on the existing `branches` resource), granted by default to the
  Owner, Admin and Accountant system roles (data step for existing organisations), editable per role like any grant. Holders
  see and act in every branch of the clinic.
- **FR-003** The **active branch** of a request: header `X-Branch-Id` (the client's switcher), else the user's default
  branch. A branch outside the user's set (without `branches:access_all`) or of another clinic → 404 `errors.branch_not_found`.
  The allowed set is read per request (cached like the permission lookup), never from the token.
- **FR-004** One helper decides every branch question: `branchScope(actor)` → `{ active, allowed: 'all' | string[] }`;
  `branchInScope(requested?)` → the requested branch if allowed, else 404, default the active branch. Every hand-rolled
  "branch of this clinic" check routes through it (appointment list / calendar / slots / next-available / today / stats /
  calls / create / walk-in / bulk; waitlist; encounter list; treatment-plan list; follow-ups; invoices / payments / insurer
  payments & receivables / cash summary / visits-to-invoice / provider income; reports and dashboards; message log; rooms,
  holidays, working hours and providers of a branch; patient import; services catalogue).
- **FR-005** Work lists of a branch-limited user cover their **allowed** branches: the active one by default; an explicit
  `branch_id` among them; never another. Lists that today have no branch filter (invoices, payments, insurer payments,
  follow-ups, visits-to-invoice) gain one for branch-limited users (their allowed set); `branches:access_all` holders keep
  today's clinic-wide answers.
- **FR-006** **Reads** of a patient's file stay clinic-wide for everyone with the grant: patient list and search become
  clinic-wide (no home-branch filter), the hub, summary, timeline, `/patients/:id/appointments`, visits, documents,
  invoices, payments and messages of the patient — all branches. A single record **read** by id (appointment, visit,
  invoice, payment, plan, document) is allowed in any branch.
- **FR-007** **Actions** on a record of a branch outside the user's set (check-in, transitions, edit, cancel, call,
  invoice, payment, refund, credit note, visit writes, plan writes, bulk) → 404 `errors.not_found` ("not one of yours").
  Creating a record (booking, walk-in, visit, invoice, plan) happens in the active branch.
- **FR-008** Admin → Users: *Branches* (multi-select, at least one, of the clinic) and *Default branch* (one of them);
  `PUT /users/:id { branch_ids, branch_id }` (Users Write); the user's own `/auth/status` and login carry `branches` (id,
  name) and `branch_id`; changing them never needs a new sign-in.
- **FR-009** Client: a header branch switcher when the user has more than one branch (or `branches:access_all` and the
  clinic has more than one): the active branch is remembered in that browser (a front-desk computer stays on its branch),
  sent as `X-Branch-Id` by the API client; pages that send `user.branch_id` today use the active branch (the session's
  `branch_id` becomes the active one, `default_branch_id` keeps the account's); `GET /branches` lists only the member's
  branches, so every branch picker (cash summary, reports, patient import) follows.
- **FR-010** Caches keyed by branch stay correct (keys already carry the branch); notifications that go "to the branch"
  (daily failure summary) go to members of that branch (`user_branches`).

## Success criteria
- A two-branch negative matrix: a Receptionist and a Doctor of branch A get 404 for branch B's work lists and actions,
  and 200 for branch B's patient-file reads; the Owner, Admin and Accountant get 200 everywhere. Every route in the RBAC
  matrix is covered.
- No list or action answers another branch's records to a branch-limited user.

## Out of scope
- Per-branch roles (a person with different roles per branch).
- Hiding patients registered in another branch (the file is clinic-wide).
