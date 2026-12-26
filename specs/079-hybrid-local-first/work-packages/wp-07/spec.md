# WP-07 | Commercial catalog and permanent rights

Draft downstream specification, 2026-12-26. Written against master `ba2c0748`. The [frozen master](../../master-plan-r3.md) §§8, 9, 26, 28-33 and 38-40, the [central register](../../progress-register.md) and the [package prompt](../../agent-prompts/WP-07-commercial-catalog-and-rights.md) govern this package. This file is the §39 template filled for WP-07. Nothing here authorizes a source change.

**Status: Specified, with one inherited gap.** Authority: the owner's standing authorization to work the plan's next unblocked task. Specification only: no implementation, no deployment, no proof run, no browser round.

**The inherited gap, stated first because it changes how this document is read.** T065's only direct prerequisite is T020, and T020 is code-complete on master but **not acceptance-complete**: its OPS-10 walk, a hosted installation exercised against this build, is still open and belongs to the owner's hosted environment (register, WP-02 row; `EV-T020-nn-OPS-10` is the record it will name). The precedent is the one set for T041 on 2026-12-26: a walk that has not happened is not a reason to park a package, it is a reason to write down what the package stands on. So this specification is written against **what the code does today**, every claim below is marked confirmed, missing, assumption or open, and §10 carries the items only that environment can close.

## 1. Objective and boundaries

**Business value.** Today a clinic's rights come from one row. `organizations.plan_id` points at a `plans` row, and that row carries a `module_keys` array; the resolver turns the array, the clinic's specialties, a live override and a global flag into the module list every request is gated by. A clinic can therefore buy *a plan*, and an operator can switch a key on or off for a while. It cannot buy one module without the plan, and nothing it buys can be kept after the subscription that sold it ends, because every grant the resolver reads carries a mandatory `ends_at`. The value of this package is a catalog a module can be sold from and a right that outlives the subscription that sold it, with the precedence rules written down so that two sources granting and withholding the same capability resolve the same way every time.

**Master trace.** Tasks T065, T066, T067, T068, T069, T070, T129, T130. Gaps: G10 (sellable module dependencies, P0), G11 (permanent and recurring rights, P0), G13 (module downgrade and RBAC, P0), G24 (backup-commercial lifecycle, P1), G30 (payment and grant fulfilment, P1), G35 (cloud backward compatibility, P1), G46 (commercial licensing scopes, P0), G75 (entitlement precedence, P0), G76 (price and agreement history, P0). Suites: COMM-01, COMM-02, COMM-03, COMM-05, COMM-06, COMM-10, COMM-11. Requirements touched: FR-008, FR-009, FR-010, FR-022, FR-023, FR-024, FR-025, FR-026, FR-027, FR-028, FR-029, FR-031, FR-032, FR-034, FR-045, FR-085, FR-086, FR-087, FR-088, FR-095. Decisions reviewed: OD-01 to OD-10, OD-31, OD-37.

**Included.**

- T065: the mapping of every commercial product the master names to the capability the product already is, with the resolver input that carries it today (§3). This is the task this slice delivers.
- T066: the approved module dependency graph, as data rather than prose, with the invalid-order refusals (§6, `data-model.md` §3).
- T129 and T130: the precedence and conflict contract, and versioned price and agreement evidence (§5, §6).
- T067 and T068: permanent grants, and recurring software and independent service subscriptions (§6).
- T069 and T070: idempotent fulfilment, then grandfathering, refunds, cancellation and reactivation (§6).
- The resolver's stage order as the one place the answer is decided, so the console, the API and a report cannot each resolve a different answer (§5).

**Excluded.** No prices. No binding commercial policy: what a permanent right means, what a refund does to one, and what grace a lapsed subscription gets were answered by the owner on 26 December 2026 and are recorded in §10 - this slice does not apply them. No store front-end beyond the surface §9.9 already names. No change to the hosted tenant state machine: `server/src/config/tenant-status.ts` and the subscription-to-clinic mapping are preserved, and a local refresh failure still never drives them (§9.8). No installer, backup or accounting work. No migration of any existing customer's rights: §9.8 stage 3 freezes existing agreements and T070 compares a proposed migration per customer.

**Release boundary.** WP-07 ships nothing to a clinic on its own. T065 is this document. T066, T129 and T130 are the contract; T067 to T070 are the implementation and the verification. The first clinic-visible effect is a module sold outside a plan, which needs T067 and T069 together, and the commercial release gate additionally needs COMM-04 and the pilot evidence WP-22 owns.

## 2. Existing implementation

Verified in this repository at `ba2c0748` by reading the source, not assumed. Each row is something this package reuses rather than rewrites.

| Fact | Where |
|---|---|
| The capability registry is one file: 27 module keys, each with a kind (`essential`, `records`, `tool`), a specialty requirement, the permission resources it owns, and a name key. Four are essential | `server/src/config/modules.ts` (`MODULES`, `ESSENTIAL_MODULE_KEYS`); the kinds are defined in the file header |
| Sub-features are guarded separately and need their parent module | `SUB_FEATURES = ['dental.perio.3d']` `server/src/config/modules.ts`; the parent rule is in `entitlement.service.ts` `compute` |
| Resolution reads four inputs: the plan's keys, unexpired overrides, the clinic's specialties, and global flags | `server/src/modules/entitlement/entitlement.repository.ts` (`findInputs`) |
| The rule, in order: essential always on; otherwise a live override decides and the specialty still applies; otherwise plan **and** specialty **and** flag | `entitlement.service.ts` `compute` |
| A record-holding module that is not entitled leaves its records readable and refuses every other action; a tool module is refused and hidden | `config/modules.ts` header; `readOnlyModules` in `compute` |
| A local installation consults only the specialty: no plan, no override, no flag, and an empty `sources` map so no chip can claim a plan it did not read | `entitlement.service.ts` `localEntitlements` |
| The resolution is cached for 60 seconds under a version key, and the cache is keyed by a stamp of the inputs themselves | `entitlement.service.ts` (`TTL_SECONDS = 60`, `VERSION_KEY`), `entitlement.repository.ts` (`findStamp`) |
| An override carries a mandatory expiry: `ends_at DateTime`, not null, unique per (clinic, key), with `enabled`, `reason` and `set_by` | `model TenantFeatureOverride`, `server/prisma/schema.prisma` |
| A limit override carries a mandatory expiry too: `ends_at DateTime`, not null, `value` null meaning unlimited | `model TenantLimitOverride`; the five limit keys are `LIMIT_KEYS` in `server/src/modules/plan/plan.constants.ts` |
| A plan is a row with a code, two prices, a limits JSON and a `module_keys` array | `model Plan`; seeded plans in `server/prisma/migrations/20261014100100_commerce_growth/migration.sql` (starter 13 keys, clinic 18, multi_branch 20, enterprise 20 with a fixed id and the default role) |
| Later capabilities were appended to the seeded plans by migration, not by a catalog | `20261021100000_tenant_lifecycle` (`org.custom_domains`), `20261023120000_dermatology_module` (`derm.chart`), `20261029150000_prescriptions` (`core.prescriptions`), `20261222220000_inventory_capability_grants` (`core.inventory`, `core.procurement`, `core.equipment`) |
| Plan changes are recorded as history, with the reason and the operator | `model OrganizationPlanChange` |
| A subscription has five states, a cycle, a scheduled plan, cancel-at-period-end, past-due tracking with a retry count and a hard-decline flag | `model Subscription`, `enum SubscriptionStatus` (`incomplete`, `active`, `past_due`, `unpaid`, `canceled`) |
| Every subscription change writes an event with the kind, the from and to status, the data and the actor | `model SubscriptionEvent`; `addEvent` in `server/src/modules/subscription/subscription.state.ts` |
| The subscription drives the clinic's status, and an operator suspension or cancellation is never moved by a payment | `subscription.state.ts` (`syncClinic`) |
| The subscription API already carries checkout, payment status, change preview, change, cancel, resume and card setup | `server/src/modules/subscription/subscription.routes.ts` (11 routes, all behind `subscription:read` or `subscription:manage`) |
| Webhook delivery is already idempotent per provider event id, and a duplicate is not a failure | `model GatewayEvent`, `@@unique([provider, event_id])`; `server/src/modules/billing-webhook/billing-webhook.repository.ts` (`recordEvent` returns null on `P2002`, `reclaimFailed`) |
| A trial is a clinic status with an end date, not a grant | `organizations.trial_ends_at` (`server/prisma/schema.prisma:528`), `server/src/modules/trial/trial.service.ts:84` |
| A suspended, cancelled or deleting clinic is restricted by a separate machine with named exceptions | `server/src/config/tenant-status.ts` (`READ_LIKE_WRITES`, `WRITES_DURING_DELETION`, `SAFE_METHODS`), `server/src/middleware/tenant-status.middleware.ts` |
| A sub-feature is refused by middleware with one message key | `server/src/middleware/feature.middleware.ts` (`requireFeature`) |
| Plan and subscription are permission resources of `core.admin`, so the commercial surface is already permission-gated | `server/src/config/modules.ts`, the `core.admin` entry |

**What is missing, confirmed by reading:**

| Gap | Finding |
|---|---|
| G11 / FR-026 | **No permanent right exists.** Every override the resolver reads has `ends_at NOT NULL`, and every other source is a plan row. Checked by reading the four inputs in `findInputs` and both override models: there is no source whose term is unbounded. |
| G10 / FR-027 | **No dependency graph exists.** No field, table or constant in `config/modules.ts` or `server/src/modules/entitlement/` names a dependency; the only dependency statements are the prose table in master §9.3 and the sub-feature parent rule, which is one hard-coded relationship. Checked by searching both files for `depend`. |
| G46 / FR-022 | **No commercial product exists.** There is no model named for a product, a catalog, an offer, a quote or a commercial order. The models whose names suggest one are clinical or procurement: `ClinicalCatalogItem`, `DrugCatalogItem`, `CatalogItem` (inventory), `ProcurementQuote` and `ProcurementOrder`. |
| G76 / FR-085 | **No price or agreement history exists.** `Plan.price_monthly` and `price_yearly` are mutated in place with an `updated_at`; there is no revision row. `PlanAgreement` is not a commercial agreement, it is the patient's accepted version of a treatment plan, and a reader who greps for it will draw the wrong conclusion. |
| G75 / FR-024 | **No precedence contract exists.** The order that decides an answer lives in `compute` as control flow, with no written table and no conflict case. Master §9.8 proposes one and requires owner approval. |
| G30 / FR-025 | **Fulfilment idempotency stops at the webhook.** `GatewayEvent` makes a duplicate delivery a no-op, and nothing records that an order line was fulfilled once, so a redelivery after a partial failure is the open case §9.8 names. |
| G13 / FR-028 | **A downgrade has no reactivation path.** `Subscription` has `canceled_at` and `resume` exists, but there is no notion of a capability held but inactive, and no case proves that disabling a module leaves its records readable and a re-enable restores access without rebuilding anything. |
| G24 | **Backup and hosting are not capabilities.** Neither has a module key: `MODULES` carries none for backup, hosting, additional hosts or devices, so four rows of master §9.3 have nothing in the registry to sell (§3.3). |

## 3. T065: the catalog mapping

This is the task this slice delivers. It is a mapping, not an implementation: every row is a decision about whether the thing master §9.3 names is already a capability in this product, and what it would take to sell it.

### 3.1 What a commercial product is in this product

A sellable unit is a tuple the resolver can already read: **a set of feature keys** (from `FEATURE_KEYS`), **a scope** (organisation, branch allowance, installation or device), **a term** (permanent, recurring, trial, promotional, temporary), and **an origin** (plan, order, manual grant). Master §9.4 requires the grant to name its capability, organisation, scope, effective period, commercial origin, version rights, audit reference and revision. Of those eight, the resolver reads the capability, the organisation and the period today, and the period is always bounded.

### 3.2 The mapping

Twenty capabilities, as master §9.3 lists them, joined to the registry at `ba2c0748`.

| Master §9.3 capability | Registry key(s) today | What carries it now | Verdict |
|---|---|---|---|
| Core clinic | `core.patients`, `core.scheduling`, `core.encounters`, `core.admin` (essential) | Nothing: `essential` is always on and cannot be switched off | Mapped. Not sellable by design, which is the intended behaviour |
| Dental chart | `dental.chart` (records, specialty `dentistry`) | Plan key plus specialty | Mapped |
| Periodontal chart | `dental.perio` (records, `dentistry`) | Plan key plus specialty | Mapped |
| Advanced periodontal research | `dental.perio.research` (tool, `dentistry`) | Plan key plus specialty; multi_branch and enterprise only | Mapped |
| Periodontal 3D | `dental.perio.3d` (sub-feature) | Parent module plus override or flag | Mapped |
| Dermatology | `derm.chart` (records, `dermatology`) | Plan key plus specialty; appended to the seeded plans by migration | Mapped |
| Treatment plans | `core.plans` (records) | Plan key | Mapped |
| Insurance | `core.billing.insurance` (records) | Plan key | Mapped |
| Full accounting | `core.accounting` (records) | Plan key. **No seeded plan carries it**: starter, clinic, multi_branch and enterprise all omit it, so it is the one capability in the registry no plan sells | Mapped, and unowned by any plan |
| Inventory | `core.inventory` (records) | Plan key; enterprise only, appended by 079's own migration | Mapped |
| Procurement | `core.procurement` (records) | Plan key; enterprise only | Mapped |
| Equipment | `core.equipment` (records) | Plan key; enterprise only | Mapped |
| Messaging | `core.communication.manual`, `core.communication.automations.basic`, `core.communication.automations.all`, `core.segmentation` | Plan keys | Mapped, one capability over four keys. A product sold as "messaging" has to name which of the four it grants |
| Advanced reports | `core.reports` (tool) | Plan key | Mapped |
| Multi-branch | `org.multibranch` (tool) plus the `branches` limit | Plan key plus limit | Mapped |
| Additional branches | the `branches` limit only | `LIMIT_KEYS`, with a live `TenantLimitOverride` possible | Mapped as a limit, not a capability. Nothing sells an allowance on its own |
| Backup | **none** | Nothing in `MODULES`. The backup feature exists (`server/src/modules/backup/`) and is not a licensed capability | Not mapped |
| Hosting | **none** | `DEPLOYMENT_PROFILE` decides the profile; no registry key and no commercial record | Not mapped |
| Additional hosts | **none** | No representation of an installation count anywhere | Not mapped |
| Devices | **none** | No representation of a registered device count | Not mapped |

### 3.3 What the mapping exposes

1. **Four capabilities in §9.3 have no key to sell**: backup, hosting, additional hosts and devices. Selling any of them needs a registry key first, and a key in `config/modules.ts` is a real change: `tests/architecture/modules.test.ts` fails on a key the plan, flag and specialty seeds do not know.
2. **One key has no product**: `clinical.exchange` is in the registry (a `tool`, carried by the clinic, multi_branch and enterprise plans and not by starter) and §9.3 does not name it. Either it is a capability sold inside another product or it should not be a key; the master does not say which.
3. **One capability no plan sells**: `core.accounting`. It is a registry key, it gates a real module, and no seeded plan grants it. Whether that is intended (accounting is an add-on sold separately) or an omission is a commercial decision (§10, OD-04).
4. **Two keys are enterprise-only by migration**: `org.custom_domains` and the three inventory capabilities were appended to a seeded plan by SQL. That is the pattern this package replaces: a capability arriving by migration is a capability nobody can sell.
5. **A name hazard to write down**: `Plan` means the commercial plan in `plans` and the patient's treatment plan in `treatment_plans`, and `PlanAgreement` is the second. Every later task in this package touches both, and a wrong join here would attach a commercial right to a patient's chart.

### 3.4 The term question

Master §9.1 states the constraint plainly: `TenantFeatureOverride` requires an expiration date, so permanent software ownership needs an additional durable right or an approved extension of the existing representation. That is T067's first decision and `data-model.md` sets out the three shapes with the one I recommend and why. Nothing in this slice picks one; T067 does, with the owner's answer on what a permanent right means (§10).

## 4. What the package must add

In dependency order, each with the gap it closes and the reason it cannot be done out of order.

| # | Change | Gap | Why here |
|---|---|---|---|
| 1 | The mapping (§3) | G46 | Nothing else can be designed before the sellable unit has a name and a key |
| 2 | The dependency graph as data: which key needs which, refused on purchase and on grant | G10 | A dependency rule enforced only in prose is enforced nowhere |
| 3 | The precedence contract: the eight stages of §9.8 as one ordered table with a conflict case per stage | G75 | Every later task adds a source, and a source added before the order is fixed is a second answer |
| 4 | Price and agreement history: an immutable offer revision, and what an order, invoice and credit line snapshot | G76 | A permanent grant is sold at a price, and a price with no revision cannot be replayed or credited exactly |
| 5 | The grant record: permanent, recurring, trial, free, promotional, temporary and manual, each with scope, origin, version rights, audit reference and revision | G11 | The resolver cannot read a source that does not exist |
| 6 | Recurring software and independent service subscriptions on top of the existing `Subscription` | G11, G24 | The second and third terms, once the record exists |
| 7 | Idempotent fulfilment: one order line fulfilled once, retryable after a partial failure | G30 | Needs the order and the grant to exist |
| 8 | Grandfathering, refunds, cancellation and reactivation, with the comparison per customer | G13, G35 | Needs all of the above to compare anything |

## 5. Architecture and dependencies

**The resolver is the one place the answer is decided.** Today `compute` takes four inputs and returns the module list, the read-only list, the feature list and a per-key source record. The contract this package adds keeps that shape and widens the inputs by two: the grant records, and the dependency graph. The console's *Features* tab, the API middleware and any report read the same answer because they all call the same function.

**Stage order.** Master §9.8 gives eight stages. They map onto the existing code as follows, and the mapping is the contract T129 verifies:

| §9.8 stage | Today | What this package adds |
|---|---|---|
| 1 Security | `tenant-status.middleware.ts`, auth, isolation | Nothing. A marketing flag must never be able to act as a security hold, and today it cannot |
| 2 Essential | `MODULES` kind `essential` | Nothing |
| 3 Legacy | the plan's keys as they stand | The frozen legacy evaluation, and the per-customer comparison |
| 4 Grants | plan plus one override per key | The union over grant sources, with no allowance counted twice |
| 5 Flags and overrides | override beats flag; flag absent or enabled and started | An intentional customer disable kept separate from an administrative restriction |
| 6 Eligibility | specialty, and the parent rule for sub-features | The dependency graph, cycles refused |
| 7 Limits | plan limits plus a live limit override | Protected minimums, and a refusal that is atomic |
| 8 Action | `requirePermission`, branch scope | Nothing: RBAC stays where it is |

**The cache is a correctness boundary, not an optimisation.** The resolution is cached for 60 seconds under a stamp of its inputs. A grant table the stamp does not include is a grant that lands up to a minute late, and §9.8 requires that expiry at a boundary cannot linger for a cache TTL. So every new source must enter `findStamp` in the same change that lets the resolver read it, and the stamp must stay injective: it hashes every free-form value today, and a new part that does not would let two different states collide.

**Local and hosted stay separate.** `localEntitlements` consults only the specialty. A local installation has no platform administrator, no plan and no store, so nothing this package adds may make a local clinic's chart depend on a commercial record. The rule to keep: a local installation's capability set is what kind of clinic it is, never what it bought.

**Downstream consumers.** WP-08 (offline verification of the signed scope), WP-09 (the console that issues and revokes grants), WP-10 (release management and support tickets), WP-11 (backup enrolment and quota), WP-12 (a second branch as an allowance), WP-13 (the owner dashboard reads what is owned), WP-15 (inventory as a capability, already done), WP-19, WP-24 (the store and checkout).

## 6. Task register

Local children, one accountable lead each, with order, dependencies and evidence. Full blocks in `tasks.md`; the master tasks are T065, T066, T129, T130, T067, T068, T069 and T070.

| Local | Master | Suite | Depends on |
|---|---|---|---|
| WP-07-T065-01 | T065 | COMM-03 | T020 (code-complete, walk open) |
| WP-07-T066-01 | T066 | COMM-03 | T065-01 |
| WP-07-T129-01 | T129 | COMM-10 | T066-01 |
| WP-07-T130-01 | T130 | COMM-11 | T066-01 |
| WP-07-T067-01 | T067 | COMM-01, COMM-02 | T129-01, T130-01 |
| WP-07-T068-01 | T068 | COMM-01, COMM-02 | T129-01, T130-01 |
| WP-07-T069-01 | T069 | COMM-06, COMM-11 | T067-01, T068-01 |
| WP-07-T070-01 | T070 | COMM-05, COMM-10 | T069-01 |

`T065-01 → T066-01 → (T129-01 ∥ T130-01) → (T067-01 ∥ T068-01) → T069-01 → T070-01`. T129-01 and T130-01 are parallel; T067-01 and T068-01 are parallel.

## 7. Acceptance

The suites are defined in `acceptance.md`. COMM-03 is this slice's own: the mapping is complete, every row cites a path, and every capability without a key is named with what it would take to give it one. The rest belong to the children and none of them has a run record.

## 8. Rollout and rollback

Nothing in this slice ships. The implementation order in §4 is the rollout order, and each step is additive: a new table, a new resolver input, a new refusal. No existing clinic's resolution changes until a grant exists for it, which is why T070 compares a proposed migration per customer before any of it is applied to a real clinic. Rollback per step is in `tasks.md`: the first four are documents and a table, the fifth adds a source, and a source is removed by deleting the rows it wrote, never by moving the resolver back.

## 9. Progress evidence

Proposed register updates, for WP-23 to apply rather than this document.

- WP-07's row moves from *not started - no code* to **Partly present**: the modules the package extends are on master (`entitlement` 10 files / 1 057 lines, `subscription` 9 / 2 040, `plan` 6 / 303, `limit` 5 / 627, `usage` 6 / 220, `trial` 6 / 220, `feature-flag` 5 / 209, `platform-billing` 8 / 907), and what its tasks add is not.
- T065's contribution row gains `EV-T065-01-COMM-03` with this document set as its evidence, and the task's state is *Specified*, never *Implemented*.
- The roll-up stays at zero accepted tasks. No run record exists.

## 10. Assumptions, blockers and decisions

**Inherited blocker.** T020's OPS-10 walk is open and needs the owner's hosted environment. The mapping in §3 does not depend on it; T069's fulfilment and T070's customer comparison do, because both are about a hosted customer.

**Assumptions, marked as such.**

- That the seeded plans in `20261014100100_commerce_growth` are the commercial baseline. No document states it; the migration is the only place the four plans are defined.
- That `clinical.exchange` is sold inside another product rather than on its own. The master does not say.
- That the store is the hosted surface §9.9 names, and that a local installation has no store at all.

**Decisions, answered by the owner on 26 December 2026.** Each was put to him with both answers and what follows from each; the reason is his, recorded so a later reader does not reopen what was closed.

1. **What a permanent right is - it survives a move to a new host, scoped to the clinic.** A one-time purchase follows the clinic, not the machine and not the version: a customer is not at fault for a dead disk, and the data model keeps `version_rights` as a nullable value on a grant, so a paid major upgrade is a value rather than a new shape. T067 builds the grant with `scope = organization` and a nullable `ends_at` for `kind = permanent` only (`data-model.md` §2, option B).
2. **OD-31, the specialty condition - the stricter rule stays.** An operator's override cannot enable a module outside the clinic's specialty. Widening later is one line; tightening after clinics have bought is a support conversation, and §9.8 stage 6 already required preserving the stricter behaviour.
3. **OD-04, accounting - an add-on, not a plan key.** No seeded plan sells it and it gates a real module, so it is sold separately and needs a store entry and a grant path. **Its price is the owner's and is not set** - nothing in this package invents one.
4. **Refunds and lapse - a 14-day grace window on both.** A refunded permanent right stops at the end of the window, and a lapsed recurring grant keeps working for the same 14 days before its keys switch off. Data is never deleted on either path, only access: a failed card must not switch a clinic off mid-morning.
5. **A trial - the grant is the record, the clinic status is derived from it.** `organizations.trial_ends_at` keeps working for everything that reads it today, and the entitlement resolver reads the trial as a grant of kind `trial`, so "what is this clinic entitled to and why" has one answer in one place.
6. **A price change - it applies from the renewal that follows the change, and the invoice keeps what was charged.** Changing what someone pays without them knowing is not acceptable and grandfathering a price forever is not either, so the change is visible on the next renewal and never retroactive to a period already billed. T130's snapshot columns carry the charged amount and the offer revision it came from.

**What these answers change in this package.** T067 builds to answers 1, 4 and 5; T130 to answer 6; the store surface to answer 3; nothing in the mapping in §3 changes, and no price is set by any of them.

## 11. Consistency check

**Against the master.** T065 to T070 and T129 to T130 keep their owners, prerequisites and gap links; no task is created, moved or re-scoped. Master §9.3's twenty capabilities are all accounted for in §3.2, including the four that have no key. The six commercial decisions in §10 are closed by the owner's answers of 26 December 2026; no price is set by any of them.

**Against the register.** T065's row is what this document set fills. The package state moves to *Partly present*, which the register already records for twelve packages whose modules are on master and whose tasks are not.

**Against neighbouring packages.** WP-12's T079-01 depends on T066 for the commercial question of a second specialty; §3.2's mapping is what T066 answers. WP-09's T083 needs the dependency graph and the precedence contract, both of which are T066 and T129. WP-15's T098 already separated inventory, procurement and equipment into capabilities of their own, and §3.2 records that as done rather than proposing it again. WP-24's T140 needs the catalog to show a customer what they may buy, which is why the catalog is defined here and the portal there.

**Against the code.** Every "confirmed" claim in §2 cites a path read at `ba2c0748`. Every "missing" claim in §2 says how it was checked: by reading the four resolver inputs, by searching the schema for a model, by searching the two resolver files for a dependency, or by reading the seeded plans.
