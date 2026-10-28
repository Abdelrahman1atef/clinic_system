# Implementation Plan: Reception Money (feedback G2)

**Branch**: `050-reception-money` | **Spec**: [spec.md](./spec.md) | **MVP**: v1.48 ([mvp-amendment.md](./mvp-amendment.md): §6, §8 r25 note,
§12 r22/25/38, §15 r16, §19, §20, §21 *Billing*). Line numbers are from `clinic_system-047` (master + 046 + the uncommitted 047 tree)
unless marked `045:`; re-check them after 045/047/048/049 merge.

## Summary
Three changes: (1) doctors' income and insurer receivables move behind a new pair `income:read`; (2) the Receptionist's Payments
Read narrows to (a) — the payments and refunds she recorded, in work lists only; (3) a read-only `GET /billing/collections`, keyed
on the **recorded instant**, feeds *My collections* and a printable hand-over slip. No new table; one migration (an index, a
permission row, data steps).

## Technical Context
Express 5 + Prisma (Postgres 15, forced RLS), React + Vite. Money in minor units through 045's `shared/currency-context.ts`
(`045: toUnits :55`, `fromUnits :58`, `amount :61`) and the client `formatMoney`; local day `shared/time.ts` (`startOfDayInZone :81`,
`addDays :47`, `nowInZone :78`); branches through 047's `branch.service.ts` (`branchInScope :60`, `worksIn :71`, `allowedBranchIds :80`).

## Constitution Check (constitution 1.4.4)
| Gate | Status |
|---|---|
| I. v1.48 amendment written before code; endpoints and rules cited | ✅ |
| II. `phases.md` item *050 Reception money* (feedback G2) | ✅ |
| III. en + ar for every string (`nav.my_collections`, `collections.*`, `resources.income`, help topic); server reuses `errors.forbidden` / `errors.not_found` | ✅ |
| IV. Kit components only; the PDF on `ReportDocument` | ✅ |
| V. `successResponse` only | ✅ |
| VI. routes → validator → controller → service → repository; `migrate dev --create-only` + hand-written data steps | ✅ |
| VII. JWT + `requirePermission` per §20 on every route; reads only → no audit entry (as the cash summary) | ✅ |
| VIII. Organisation on every query; 047 branch scope; §19 index | ✅ |
| IX. Tests first: §20 replay, the scope regression, collections, data-step replay, client navigation and pages | ✅ |
| 1.2.0: the previous release runs on the migrated DB (it ignores `income:read`; its controller reads the Receptionist's `own` as `all` → a rollback restores today's view, never a lock-out); no public route; nothing sensitive logged | ✅ |
| 1.3.0/1.4.0: org in every new repository function; `received_by`/`branch_id` resolved within the org; two-org test; `income` → `core.billing` (records: reads survive a plan change) | ✅ |
No violation → the Complexity Tracking table is empty.

## §20 changes
- `server/src/config/permissions.ts:113`: `row('payments','read', true, true, false, false, true, true)` → receptionist `'own'`. The
  catalogue (`:160-163`) then offers `own` on `payments:read` in the role editor.
- New row after `:115`: `row('income','read', true, true, 'own', false, false, true)`. `SCOPE_RANK :209` is unchanged.
- `server/src/config/modules.ts:40`: add `'income'` to `core.billing` (checked by `tests/architecture/modules.test.ts`).
- Why a data step: only the Owner role is topped up at boot (`permission.repository.ts:103-115` `syncOwnerGrants`); other system
  roles are never topped up (`permission.service.ts:126`).

## Migration `server/prisma/migrations/<ts>_reception_money/migration.sql`
- `CREATE INDEX "payments_organization_id_received_by_created_at_idx" ON "payments"("organization_id","received_by","created_at");`
  This is `@@index([organization_id, received_by, created_at])` on model Payment (`schema.prisma:2408-2439`).
- **DATA STEP 1**: `INSERT INTO "permissions" … ('income','read') ON CONFLICT DO NOTHING`.
- **DATA STEP 2**: system defaults `VALUES ('owner','all'),('admin','all'),('accountant','all'),('doctor','own')`, joined to
  `roles` (`is_system`) and the permission, `ON CONFLICT ("role_id","permission_id") DO NOTHING`. This is the form of
  `20261023120000_dermatology_module:333-343`.
- **DATA STEP 3**: every `is_system = false` role holding `invoices:read` gets `income:read` at
  `CASE WHEN rp.scope = 'all' THEN 'all' ELSE 'own' END`, `ON CONFLICT DO NOTHING`.
- **DATA STEP 4**: `UPDATE role_permissions rp SET scope = 'own' FROM roles r, permissions p WHERE r.id = rp.role_id AND r.is_system
  AND r.slug = 'receptionist' AND p.id = rp.permission_id AND p.resource = 'payments' AND p.action = 'read' AND rp.scope = 'all'`.
- The steps run as the migration role, like `20261023100000_front_desk:25-37` and `20261027210000_branch_access`.
  `role_permissions.organization_id` is filled by its parent trigger.
- The migration is not destructive, so `check-migration-safety.mjs` needs no `rollback-safe` line.
- Rollback: `server/prisma/rollback/<ts>_reception_money.sql` sets the scope back to `all` and deletes the `income` grants and row.

## Server
- **Gates**:
  - `modules/billing/billing.routes.ts:15`: provider income → `requirePermission('income','read')`.
  - New route: `router.get('/collections', requirePermission('payments','read'), validateCollections, validate422, getCollections)`.
  - `modules/insurer-payment/insurer-payment.routes.ts:14` (list) and `:20` (receivables) → `('income','read')`.
- **Scope mapping (FR-004)**: today `billing.controller.ts:14` and `insurer-payment.controller.ts:14` map every scope except
  `summary` to `all` — the fail-open that would turn the doctor's new `own` into everyone's income. The change:
  - `scopeOf = (req) => resolvedPermission(req)?.scope === 'all' ? 'all' : 'self'`.
  - `Scope` becomes `'all' | 'self'` (`billing.service.ts:25`, insurer service).
  - `'summary'` → `'self'` at `billing.service.ts:136,145,146` (provider income), `:262` (visits to invoice) and
    `insurer-payment.service.ts:36,158`.
- **Payments list**:
  - `payment.controller.ts:19` passes `resolvedPermission(req)?.scope`.
  - `payment.service.ts:102-114`: when the scope is not `all` and neither `patient_id` nor `invoice_id` is given → `own_receiver: actor.id`.
  - `payment.repository.ts:35-44` `whereOf` ANDs it, so another `received_by` gives an empty list.
- **Cash summary**:
  - `billing.controller.ts:16-17` passes the scope.
  - `billing.service.ts:65-110`: when the scope is not `all` → `findDayPayments(org, branch, day, actor.id)`.
  - `billing.repository.ts:31-40` takes an optional `received_by`; `by_receiver` then holds only self.
- **Collections** (inside the billing module):
  - `billing.validator.ts`: `validateCollections` (`date` YYYY-MM-DD, `branch_id` and `received_by` UUIDs).
  - `billing.service.ts collections(q, actor, scope)`:
    - `branch_id = await branchInScope(q.branch_id, actor)`; `day = q.date ?? today` in the organisation's time zone.
    - Under `self`: another `q.received_by` → `forbidden()`, else the caller. Under `all`: `q.received_by ?? actor.id`, and an
      unknown id → `notFound('errors.not_found')`.
    - Window: `[startOfDayInZone(day), startOfDayInZone(addDays(day, 1)))` on `created_at`.
    - Buckets in minor units by method, with a count. `cash_to_hand_over` = cash received − cash refunded.
    - `back_dated = isoDate(payment_date) !== dateInZone(created_at, tz)`; `invoice_count` = distinct invoices of the payment rows.
  - `billing.repository.ts`:
    - `findCollections(org, received_by, branch_id, from, to)` (`created_at` gte/lt, `invoice: { branch_id }`, invoice and
      patient refs, `orderBy created_at, id`);
    - `findCashier(id, org)` (`PERSON_SELECT` + `employee_number`);
    - `branchName(id, org)`.
- **Untouched**: `invoice.hooks.ts:95-102` `fee_payments` (any Payments Read scope), payment create/refund
  (`payment.service.ts:52-87,144-175`), visits to invoice, the check-in payment gate.

## Client
- **Navigation** (`layout/navigation.ts`):
  `NavItem.narrowScope?: boolean` (held below full scope; `visibleSections :128-132` shows it when `canAny && !canFullyAny`);
  `:49` Payments, `:53` Cash summary `fullScope: true`; `:51` Receivables, `:55` Provider income → `['income:read']`; new item after
  Invoices `{ to: '/billing/collections', labelKey: 'nav.my_collections', icon: HandCoins, permissions: ['payments:read'], narrowScope: true }`.
  Result: Receptionist = Invoices + My collections; Doctor unchanged; Owner, Admin, Accountant keep five entries.
- **Routes** (`App.tsx`): `:202,:204` get `fullScope`; `:203,:205` → `income:read`; a lazy `billing/collections`
  (`payments:read`) → `pages/MyCollections.tsx`.
- **API** (`api/billing.ts :30,:101`): `Collections` type + `collections({ date, branch_id, received_by })`.
- **`pages/MyCollections.tsx`** (new): `?date`, `?received_by`, `?branch_id`; StatsGrid (received, refunded, net, *Cash to hand
  over*); *By method* card; *Payments* / *Refunds* tables (`invoicePath` links, *Dated …* `Badge`); *Print hand-over slip* via `printPdf`.
- **`reports/CollectionsSlipReport.tsx`** (new): built on `ReportDocument`/`ReportSection`, like `CashSummaryReport.tsx:32-44`.
  Signature blocks *Handed over by* / *Received by* (name, signature, time) as in `PhotoConsentReport.tsx:36-40`. No report event.
- **`income:read` call sites**: `pages/CashSummary.tsx:146-154` receiver names link to `/billing/collections?received_by=&date=&branch_id=`;
  `pages/MyIncome.tsx:33` and `pages/Invoices.tsx:57,68` → `canFully('income','read')`; `dashboard/MyCard.tsx:51` →
  `can('income','read')`; `dashboard/FinanceDashboard.tsx:49,78` (income link), `:89` (cash summary when `canFully`, else *My collections*).
- **i18n**:
  - `public/locales/{en,ar}/translation.json`: `nav.my_collections` «تحصيلاتي», `resources.income` «الدخل والمستحقات», and
    `collections.*`: title, title_of, cash_to_hand_over «النقد المطلوب تسليمه», by_method, payments, refunds, recorded_at,
    back_dated, invoice_count, empty, print_slip «طباعة إيصال التسليم», slip.title «إيصال تسليم العهدة», slip.handed_over_by
    «سلّمه», slip.received_by «استلمه», slip.name, slip.signature, slip.time.
  - Help: `components/help/helpTopics.ts:47` adds `{ id: 'my_collections', roles: ['receptionist'], screens: ['billing/collections'] }`
    + `help.json` en/ar.

## Tests (first; each seen failing on `master`)
- **Server — §20**: `tests/rbac/matrix.test.ts :267-271` → `income:read`, add `billing/collections` → `payments:read`, spot
  checks `:801-827`; `tests/architecture/auth-matrix.test.ts :288` `CONTRACT` += collections.
- **Server — new files**:
  - `tests/billing/income-read.test.ts`: receptionist 403 ×3; doctor own / 403 / narrowed / empty; accountant picker; a custom
    `own` role never reads another doctor.
  - `tests/billing/payments-own-scope.test.ts`: `/payments` (a) own, `received_by=<other>` → `[]`, patient/invoice whole; cash
    summary (a) own; full scope unchanged; `fee_payments` whole.
  - `tests/billing/collections.test.ts`: local day by `created_at`, back-dated row, refund in the refunder's, figures, 403/404,
    047 two branches, two organisations, a check-in-and-pay row.
  - `tests/migrations/reception-money-grants.test.ts` (pattern `branch-access.test.ts`): the four steps, an edited role
    untouched, idempotent.
- **Server — updated**: `tests/billing/insurer.test.ts:200` (receptionist 200 → 403); `overdue-cash.test.ts:155` stays 200
  (own rows now).
- **Client**: new `test/layout/navigation.050.test.ts` (three roles' Billing sections), `test/pages/MyCollections.test.tsx`,
  `test/reports/CollectionsSlipReport.test.tsx`; updated `MyIncome`, `Invoices`, `CashSummary`, `FinanceDashboard` tests; must stay
  green: `TodayCard.checkin`/`.awaiting`, `permission-labels.test.ts` (`resources.income`), locale parity.

## Sequencing and size
- **Order**: build after 045, 047, 048 and 049 merge (047's T009 edits the same billing list services; 045 the money helpers).
- **Gate**: AGENTS.md §3 full gate: server folders billing, rbac, architecture, migrations, branches (one file per process); client
  4 shards + `build:check`; migration checks.
- **Size**: server ≈ 12 files / 300 lines + 45 SQL; client ≈ 14 / 450; tests ≈ 11 / 650; docs ≈ 8. **≈ 45 files, ≈ 1,450 lines (M).**
