# Implementation Plan: Bill hand-off (052)

**Branch**: `052-bill-handoff` | **Spec**: [spec.md](./spec.md) | **MVP**: v1.50 ([mvp-amendment.md](./mvp-amendment.md)) —
§5, §8 r21/r27, §9 r9/r21/r23, §12 r13/r14/r16/r19/r27/r29/r35 + new rules, §19, §20, §21. Lane 3: build only after the
owner's "go" (given 2026-10-28) and after 045–051 are merged; merge only on the owner's "merge".

## Technical context
Server Express 5 + Prisma 5 (layers routes → validator → controller → service → repository); client React 19 + kit. No new
dependency, table, environment variable, job or row-level-security change. Line numbers below are `clinic_system-047`'s
(ce8f70d); 045 moves `invoice.service.ts` lines but not its functions — locate by name.

## Migration `20261029130000_bill_handoff` (one; timestamp after 051's last)
```sql
-- 052 (MVP v1.50 §12 rules 38–39, §5): the bill route of an invoice, more than one live invoice per visit (one draft),
-- the free follow-up allowance, and the Invoices Send grant.
-- rollback-safe: additive columns with defaults; the unique index narrows from "live" to "draft" — the previous release
-- still gets P2002 on a second draft and reads a visit's invoice with findFirst (correct until a visit has a supplementary
-- invoice; roll back only before the first one — quickstart).
CREATE TYPE "InvoiceBillAs" AS ENUM ('coverage', 'cash');
ALTER TABLE "invoices" ADD COLUMN "bill_as" "InvoiceBillAs" NOT NULL DEFAULT 'coverage';
DROP INDEX "invoices_encounter_live_key";
CREATE UNIQUE INDEX "invoices_encounter_draft_key" ON "invoices"("encounter_id")
  WHERE "encounter_id" IS NOT NULL AND "status" = 'draft';
CREATE INDEX "invoices_encounter_id_idx" ON "invoices"("encounter_id");
ALTER TABLE "organizations" ADD COLUMN "free_follow_ups" SMALLINT,
  ADD CONSTRAINT "organizations_free_follow_ups_check" CHECK ("free_follow_ups" IS NULL OR "free_follow_ups" BETWEEN 1 AND 20);
-- DATA STEP (as 20261023100000_front_desk:25-… did for invoices:discount): permission invoices:send; grants on every
-- organisation's system roles — owner all, admin all, doctor own; custom roles none. Idempotent (ON CONFLICT DO NOTHING).
```
No organisation row is rewritten (existing clinics keep `free_follow_ups` NULL; new clinics get 1 from the application, no
database default — spec Assumptions). `check-migration-safety.mjs` flags none
of its patterns (DROP INDEX is not listed, `scripts/check-migration-safety.mjs:18-25`); the note documents the rollback.
`schema.prisma`: enum `InvoiceBillAs`, `Invoice.bill_as`, `@@index([encounter_id])`, the hand-written index comment
(:2296-2297) renamed; `Organization.free_follow_ups Int? @db.SmallInt` beside `follow_up_window_days` (:502).

## Server
- **Permission** `config/permissions.ts:108-115`: `row('invoices', 'send', true, true, 'own', false, false, false)`; module
  `core.billing` by resource (`config/modules.ts:40`) — a clinic without billing gets no Send (records stay readable).
- **Visit category** `shared/visit-category.ts`: `VisitHistoryEntry.has_procedures?: boolean` (absent = false),
  `VisitCategoryInput.freeFollowUps?: number | null`; after :85 count `since.slice(1)` completed `follow_up` without
  procedures; `≥ freeFollowUps` → `{ ...none }`. `encounter.repository.ts:48-51` select `_count.procedures` (status
  completed), mapped to `has_procedures`; `findCategorySettings` :83-84 + `DEFAULT_CATEGORY_SETTINGS`
  (`encounter.service.ts:156`, `free_follow_ups: null`); callers `encounter.service.ts:172-177`,
  `encounter.visit-category.ts:46-52, 98-105` (+ `free_follow_ups` in the :61-67 answer).
- **Organisation** `organization.constants.ts:14` (updatable list), `organization.validator.ts` (optional, `null` or int
  1–20, `validation.out_of_range`); audited as the organisation update (middleware); every new clinic is created with 1
  (console provisioning and self-service sign-up through `provisionTenant`, the bootstrap and demo CLIs, `scripts/seed.ts`);
  existing clinics keep NULL and the 049 setup list (`onboarding.service.ts`) gains the recommended item `free_follow_ups`
  (`/admin/org`, done once a number is chosen).
- **Invoice repository** `invoice.repository.ts`: `findLiveByEncounter` (:85) → `findVisitInvoices(encounter_id, tx)`
  (live, newest first) + `findDraftByEncounter`; `findLiveByEncounters` (:131) returns all live rows; `lockVisitInvoices(tx,
  encounter_id)` (`SELECT … FOR UPDATE`); `visitHasConsultation` (:106) takes `exceptInvoiceId`; `DETAIL_INCLUDE` payments
  (:24) + `receiver` (as :125); `findVisitPayments(invoice_ids)` for *Collected by*; `findLineOwners(procedure_ids)` (row →
  invoice, direct line or plan chain — reuse :271-282, :311-345).
- **Invoice service** `invoice.service.ts`:
  - `snapshotOn(…, billAs)` (:89-103): `cash` → `{ file_type: 'cash', insurance_company_id: null, discount_pct: null,
    copay_pct: null, medication_copay_pct: null, coverage_expired: false }` + tax as today; `writeDraft` (:294-312)
    stores `bill_as`; `refreshInvoice` (:1086-1130), `draftOrReason` (:612-643), `redoDraft` (:649-681) pass the stored
    one; `REFRESHED_FIELDS` (:1133) + `bill_as`; `updateInvoice` (:1014-1040) accepts `bill_as` → re-snapshot then
    `reprice`.
  - `encounterLines` (:129-164): no consultation line when another live invoice of the visit exists (`supplementary`).
  - `sendVisitBill(encounterId, billAs, actor, scope, meta)` — FR-002/003; outcome audit via `recordCreate` (+ `bill_as`,
    `supplementary`) or `recordInvoice('update', …)` with `bill_as` and `lineRef` lines (as :1124-1128).
  - `draftOnCompletion` (:688-697) and `invoiceForEncounter` (:346-355) — FR-006; race fallbacks (:336, :639, :676) read
    the open draft; `waiveVisit` (:710) any live; `cancelDraftOfCancelledVisit` (:1153) the draft.
  - Plural readers — `billingStateOf` callers, `visitConsultation` (:371-395), `todayInvoices` (:1317-1320),
    `todayBillingStates` (:720-735): one helper `shownInvoice(rows)` = draft ?? newest with patient balance > 0 ?? newest.
  - `visitBilling(encounterId, actor, scope)` — FR-014 (`collected_by` only when the caller holds Payments Read; net
    amounts with `toUnits`/`fromUnits`); `assertVisitCancellable(tx, encounterId)` — FR-017.
  - `presentDetail` (:910-917) payments + `received_by_user: { ...personRef(receiver), employee_number }`.
- **Routes** `invoice.routes.ts`: `encounterBillRoutes` POST `/` (`requirePermission('invoices','send')`,
  `validateSendBill`), `encounterBillingRoutes` GET `/` (`invoices:read`); `app.ts:194-196` mounts
  `/api/v1/encounters/:encounterId/bill` and `/billing` before the encounter router; controller passes `scopeOf(req)`.
  `audit.registry.ts:97` encounters `selfAudited: ['intake', 'invoice', 'bill']`.
- **Hooks** `shared/clinical-hooks.ts`: `BeforeEncounterCancelContext { actor, encounter, tx }` +
  `runBeforeEncounterCancel` (propagates, like :123-135); `encounter.service.ts:413-415` calls it inside the
  `updateAlongside` callback (`encounter.repository.ts:116-120` rolls back on throw); `invoice.hooks.ts:26-39` registers
  `beforeEncounterCancel` → `assertVisitCancellable`; the `invoice` card field (:59-70) adds `source`.
- **Billing** `billing.repository.ts:112-131`: `stale_draft` base allows `in_progress`; :146 orders `status` draft first.
- **i18n** `server/src/config/locales/{en,ar}`: the 409 reuses `invoice.nothing_to_bill` with `details.reason`, worded per
  reason by `invoice.nothing_to_bill_reason.{free_follow_up,covered_by_plan,paid_at_check_in,no_fee}`;
  `invoice.visit_closed`, `encounter.has_issued_invoice`, `billing.route_frozen`, `messages.bill_sent`.

## Client
- `api/invoices.ts` (:176-197): `sendBill(encounterId, billAs)`, `visitBilling(encounterId)` types; `bill_as` on
  `InvoiceDetail`, `received_by_user` on payments; `api/organizations.ts` `free_follow_ups` + `FREE_FOLLOW_UPS {1,20}`.
- `pages/Encounter.tsx:575-602` `servicesBilling` (FR-010) reading `visitBilling` instead of `visitConsultation` (:296-298).
- `components/encounters/VisitServicesCard.tsx` *Collected by* (FR-016) + `CollectedByCell.tsx` (kit popover / Modal).
- `pages/Invoice.tsx` — *Bill as* `Select` on a draft (Invoices Create), "Billed as cash — insurance not used" line,
  *Received by* column (:438-444); `components/billing/BillingTab.tsx:221-227` *Received by*.
- `components/appointments/useTodayActions.tsx:106-126` in-progress bill (FR-009); `api/appointments.ts` card `invoice.source`.
- `pages/AdminOrg.tsx:172-189` *Free follow-ups in the window* (empty = no limit) with hint.
- `public/locales/{en,ar}/translation.json` + `help.json` (visit topic line); AdminRoles shows the new pair (`actions.send`).

## Money rules touched (H4) and the test that proves each
| Rule | Change | Test (written first, seen red) |
|---|---|---|
| §12 r16 coverage snapshot | `bill_as` cash = cash snapshot; `coverage` unchanged; route kept on refresh / redo / close / desk switch | `tests/billing/bill-as.test.ts` |
| §12 r13 automatic draft | also made by *Send*; close after send refreshes it | `tests/billing/send-bill.test.ts` |
| §12 r14 lines | supplementary: no consultation, only work on no live invoice; plan-billed work skipped (unchanged) | `tests/billing/supplementary-invoice.test.ts` |
| §12 r27 billing state / reasons | plural live invoices; no reason before close; re-completion with issued + new work | `send-bill`, `supplementary-invoice`; `no-charge.test.ts` stays green |
| §12 r29 check-in consultation | skipped on a send too; nothing else → 409 `paid_at_check_in` | `send-bill.test.ts` |
| §12 r30 discount | invoice discount and hand lines kept on a rebuild; the doctor never sets one | `send-bill.test.ts` |
| §12 r17 / r32 numbering, attribution | supplementary numbered at issue; attributed to the visit's provider (income, reports) | `supplementary-invoice.test.ts`, `tests/billing/provider-income.test.ts` (+1 case) |
| §12 r19 cancel | visit cancel refused while an issued invoice is uncredited; issue/cancel race | `tests/encounters/cancel-billed-visit.test.ts` |
| §9 r23 + §12 r14 fee | allowance used → new consultation fee at check-in / walk-in / board | `visit-category-reference.json` + `tests/workspace/visit-category.test.ts`, `tests/billing/free-follow-ups.test.ts` |
| `billing-math.ts` parity | untouched | `tests/billing/math.test.ts`, client `math.test.ts` stay green |

Changed expectation (A8-2 closed): `tests/billing/invoice-from-visit.test.ts:208-224` — the issued invoice stays as it
was **and** a supplementary draft holds *Late*.

## Other tests
Route matrices `tests/rbac/matrix.test.ts` (+ `/bill` `invoices:send`, `/billing` `invoices:read`, as :243-244),
`tests/architecture/auth-matrix.test.ts`; `tests/migrations/bill-handoff-grants.test.ts` (as `discount-permission.test.ts`);
audit (`tests/audit/registry.test.ts`; one entry per send); the `free_follow_ups` range beside the window's
(`tests/workspace/visit-category.test.ts:370-380`); two-organisation and branch (047) refusals in `send-bill.test.ts`;
client tests listed in tasks.

## Constitution Check
| Gate | Status |
|---|---|
| I Spec §§ cited; v1.50 amendment before code | ✅ mvp-amendment.md |
| II `phases.md` Phase 6 item (after 051's) | ✅ |
| III en + ar for every string; API messages via `req.t()` | ✅ FR-019 |
| IV kit only (Select, Button, Badge, Modal popover), tokens only | ✅ |
| V responses via `utils/response.ts` (201 created / 200) | ✅ |
| VI layers; validators on `POST /bill`, `PUT /invoices/:id`, `PUT /organizations/:id`; one committed migration; enum typed | ✅ |
| VII JWT + §20 pair on both new routes; audit per send / desk switch / org change | ✅ |
| VIII organisation scope in every repository call; no new table; §19 indexes | ✅ |
| IX tests for acceptance, races, §21 rows | ✅ |
| 1.2.0 rollback-safe note; no expensive public route; nothing sensitive logged | ✅ |
| 1.3.0 / 1.4.0 two-organisation tests; RLS unchanged; `invoices:send` mapped to `core.billing` | ✅ |
| New runtime dependency | none |

## Risks
Plural invoices touch every `findLiveByEncounter(s)` call site — each listed above and covered; e2e journeys (`reception.spec.ts`, `critical-path`)
gain a *Send bill* step only when the machine allows (owner otherwise).
