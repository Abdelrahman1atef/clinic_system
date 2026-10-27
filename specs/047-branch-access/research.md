# Research: Branch Access (TEN-02) — the code map (2026-10-27, master at 1083624 + 046)

Read-only map made by a search agent in the session; `S` = `server/src/`, `C` = `client/src/`.

## R1 — How a user relates to branches today
- One branch per user per clinic: `users.branch_id` (required, `schema.prisma` User); no many-to-many table.
- The token carries `branch_id` (`S/modules/auth/auth.service.ts` access token; `auth.middleware.ts` sets `req.user.branch_id`);
  no header can override it; a branch change does not end sessions (`user.service.ts` revokes only on password / deactivation).
  Permissions, by contrast, are read per request (`role.middleware.ts`).
- Scopes `all` / `own` / `summary` / `financial` narrow by provider or money, never by branch (`config/permissions.ts`).
- Client: no switcher, no branch header (`C/api/client.ts` sends Accept-Language + Authorization only).

**Decision**: `user_branches` table + `users.branch_id` as the default; the allowed set read per request (cached with the
permission lookup); the active branch from an `X-Branch-Id` header the client sends. *Rejected*: putting the branch list in the
token (stale up to 15 min after an admin change), a role-slug check for "all branches" (roles are editable and copied) — a
permission `branches:access_all` instead.

## R2 — Three behaviours today
1. Optional `?branch_id=` defaulting to the user's branch, any branch of the clinic accepted (`branch.service.ts`
   `branchInScope`): appointment list / calendar, waitlist list, cash summary, patient list / search.
2. Fixed to `actor.branch_id`, no parameter, even for the Owner: encounter list (`encounter.service.ts` list), treatment-plan
   list, message log (`message.service.ts`), services catalogue.
3. No branch filter: invoices, payments, insurer payments and receivables, visits-to-invoice, provider income, follow-ups
   (incl. perio recalls and biopsies), segments (Owner/Admin only), users list.
Hand-rolled "branch of this clinic" checks outside `branchInScope`: appointment slots / next-available / today / stats /
calls / create (`loadContext`) / walk-in; report `branchOf`; rooms / holidays / working hours (`getBranch`); providers;
patient import.

**Decision**: one helper (`branchScope` / `branchInScope`) for all of them; group 2 gains `?branch_id` among the allowed;
group 3 gains the allowed-set filter for branch-limited users only.

## R3 — The patient file today is inconsistent
Hub *Appointments* and *Visits* tabs are limited to the user's branch (they call the work-list endpoints); the summary, the
timeline, the Billing tab and `/patients/:id/appointments` are clinic-wide.

**Decision** (owner: *everything*): the file is clinic-wide — the hub tabs call patient-scoped reads that ignore the branch.

## R4 — Records addressed by id
Every get / update / transition by id checks the clinic only (`appointment.repository.ts` `findById`, encounter, invoice,
payment, waitlist, plan). **Decision**: reads stay clinic-wide (the patient file); **actions** check the record's branch
against the allowed set (404 "not one of yours", the own-scope convention).

## R5 — Row-level security
Policies compare `organization_id` only; `branch_id` is in no policy. **Decision**: branch access stays in the services (it is
a staffing rule inside one clinic, not a tenancy wall); RLS unchanged; `user_branches` gets the tenant policy.

## R6 — Tests that change
`tests/tenancy/branch-scope.test.ts` (Owner token — keeps passing; add a non-owner matrix); `communication/list-resend.test.ts`
(the Owner's message log now offers other branches by `branch_id`); `communication/notifications.test.ts` (failure summary to
branch members); `encounters/assistant-findings.test.ts`, `documents/read.test.ts`, `cycle/rebook.test.ts`,
`workspace/people.test.ts`; reports and dashboard tests with the Owner token keep passing.
