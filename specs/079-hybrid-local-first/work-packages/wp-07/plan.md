# WP-07 | Implementation plan

Companion to `spec.md`. Written at `ba2c0748`. This plan says how the work is shaped, what the smallest change per requirement is, which paths it touches, what it migrates and what it risks. It authorizes nothing.

## 1. Shape of the work

Eight master tasks in four stages. The order is not a preference: a grant record designed before the precedence contract is a record with an unknown number of sources, and a store built before the catalog is a screen with nothing to sell.

| Stage | Tasks | What it settles | Can it be reviewed alone |
|---|---|---|---|
| 1 | T065 | What a sellable unit is, and which registry key each master capability already is | Yes, this slice |
| 2 | T066, T129, T130 | The dependency graph as data, the precedence contract, the price and agreement revision | Yes, each on its own |
| 3 | T067, T068 | The grant record, and recurring software and independent service subscriptions | Only after stage 2: both add a source to a resolver whose order is fixed there |
| 4 | T069, T070 | Idempotent fulfilment, then grandfathering, refunds, cancellation and reactivation | Only after stage 3: there is nothing to fulfil or grandfather before a grant exists |

T065 and T066 are one review apart from a working system that sells nothing; that is the intended shape. The package's value arrives at stage 3, and stage 4 is what makes it safe to apply to a clinic that already has rights.

## 2. Smallest change per requirement

Each row is the smallest change that could satisfy the requirement, not the largest one that could be justified. Anything larger needs a reproduced technical blocker.

| Requirement | Smallest change | Why not less |
|---|---|---|
| FR-022, G10, FR-027: sell modules independently, with dependencies | A `dependencies` array on the module definition in `config/modules.ts`, a validation at startup and in the architecture test, and a refusal at purchase and at grant time | A rule enforced only where a product is bought is enforced nowhere: a manual grant bypasses it |
| FR-026, G11: permanent and temporary grants | One grant table whose `ends_at` is nullable, read by the resolver as a fifth input | Extending `TenantFeatureOverride.ends_at` to nullable changes the meaning of an existing row: an override is an exception an operator sets with a reason and an expiry, and a permanent right is a purchase. Two records, two lifetimes |
| FR-024, G75: precedence | The eight stages of master §9.8 as one ordered function with a table test per stage, and a conflict case that walks two sources granting and withholding the same key | Writing the order in the console instead would leave the API resolving a different answer |
| FR-085, G76: price and agreement history | An immutable offer revision row, and the snapshot columns an order, invoice and credit line need | Storing the price on the order alone loses the offer it came from, and a credit cannot be replayed |
| FR-023, FR-045: the catalog and the console | The catalog as a read over registry keys plus offer revisions; the console reuses `platform-billing`'s audit registry | A second catalog table duplicating `MODULES` is a second source of truth for what a capability is |
| FR-025, G30: idempotent fulfilment | A uniqueness key on the order line, and a fulfilment attempt record with its own outcome, in one transaction with the grant it writes | The webhook's own idempotency (`GatewayEvent`) is per delivery, not per order line, so a redelivery after a partial failure is still open |
| FR-028, G13: downgrade and reactivation | Keep the grant row after its term ends, and have the resolver read it as held-but-inactive rather than delete it | Deleting a grant on expiry loses the record a reactivation restores from |

## 3. Affected paths

| Area | Paths | Change |
|---|---|---|
| The registry | `server/src/config/modules.ts`, `server/tests/architecture/modules.test.ts` | Dependencies as data; new keys only if the owner decides backup, hosting, hosts or devices become sellable |
| The resolver | `server/src/modules/entitlement/entitlement.repository.ts`, `entitlement.service.ts` | A fifth input, the dependency stage, and the new sources in `findStamp` |
| The grant record | `server/prisma/schema.prisma`, a migration under `server/prisma/migrations/`, a module under `server/src/modules/` | New tables, RLS, tenant classification (`server/src/shared/tenant-tables.ts`), and the `rls-check` exempt list if a table is allowed an `organization_id` without a policy |
| The catalog and offers | `server/src/modules/plan/`, `server/src/modules/platform-billing/` | The offer revision and its read paths; the console reuses the existing audit registry |
| Subscription | `server/src/modules/subscription/` | Independent service subscriptions on the existing model, and the state machine extended rather than replaced |
| Fulfilment | `server/src/modules/billing-webhook/`, a fulfilment module | Order-line idempotency and the fulfilment attempt record |
| Docs and API | `docs/api/openapi.json`, `server/src/config/locales/{en,ar}/translation.json` | New routes and their messages, both locales, regenerated outside CI |

## 4. Migration and data

- **New tables only.** No existing column changes meaning. The one exception to consider and reject: making `TenantFeatureOverride.ends_at` nullable, which §2 rejects.
- **Existing clinics are not migrated by this package.** Master §9.8 stage 3 freezes every existing agreement, and T070 compares a proposed migration per customer before anything is applied.
- **A new organisation table must be classified** in `server/src/shared/tenant-tables.ts` as KEEP or DELETE, plus NOT_EXPORTED if it is not clinic data, or `server/tests/architecture/tenant-tables.test.ts` goes red. A grant table is commercial data about a clinic: KEEP for the clinic's own export, and it carries `organization_id` with the tenant policy every clinic table has.
- **Seeded plans stay as they are.** `20261014100100_commerce_growth` and the later appends are the baseline this package reads; it does not rewrite them. A capability arriving by migration is what §3.3 finding 4 records, and the fix is the catalog, not another append.
- **The `plans.module_keys` array stays.** It is how a plan grants a capability today and every existing clinic depends on it. A grant is an additional source, never a replacement.

## 5. Risks

| Risk | Why it bites | Mitigation |
|---|---|---|
| The cache hides a grant for up to 60 seconds | The stamp is the only invalidation, and a source outside it is invisible until the TTL expires | Every new source enters `findStamp` in the same change; a test asserts that writing a grant changes the stamp |
| Two answers, one capability | The console, the API and a report resolving separately is the classic failure of this design | One function decides; the source chips are the function's own output |
| A permanent right that is really a subscription | A nullable `ends_at` on the existing override is the tempting shortcut, and it makes an operator's exception indistinguishable from a purchase | Two records, two lifetimes, and a test that a temporary override expiring never removes a permanent grant |
| A migration that grants a capability to everyone | The pattern already in the tree: `array_append` to a seeded plan | No plan rewrite in this package; a capability is sold, not appended |
| A local installation that depends on a commercial record | `localEntitlements` consults the specialty only, and the store is refused locally | A test that a local resolution is unchanged when a grant table is populated |
| The name `Plan` | It means the commercial plan in `plans` and the patient's treatment plan in `treatment_plans`; `PlanAgreement` is the second | Every join in this package names the model's table, and a review item checks it |

## 6. Rollout

Nothing ships from this slice. Stage 3 is the first clinic-visible change, and it ships behind the existing `subscription:manage` permission with the console's audit trail. Stage 4 is what a real clinic's rights are compared against before any migration. A commercial release additionally needs COMM-04 and the pilot evidence WP-22 owns, and neither is in this package.

## 7. Estimates

| Local | Task | Estimate | Basis |
|---|---|---|---|
| WP-07-T065-01 | The mapping | 1-2 days | This document set |
| WP-07-T066-01 | Dependency graph as data | 2 days | A constant, a validator, an architecture test and the refusals |
| WP-07-T129-01 | Precedence contract | 2-3 days | Eight stages, a table test per stage, and the conflict cases |
| WP-07-T130-01 | Price and agreement history | 3-4 days | Two tables, the snapshot columns and the replay case |
| WP-07-T067-01 | Permanent grants | 4-5 days | A table, the resolver input, the stamp, RLS and the classification |
| WP-07-T068-01 | Recurring and independent service subscriptions | 4-5 days | The existing subscription model extended, and the state machine's new transitions |
| WP-07-T069-01 | Idempotent fulfilment | 4-5 days | The order line, the attempt record, and the partial-failure case |
| WP-07-T070-01 | Grandfathering, refunds, cancellation, reactivation | 5-6 days | Four suites and the per-customer comparison |

Estimates are engineering estimates under master §30, not commitments, and they exclude the owner decisions in `spec.md` §10.
