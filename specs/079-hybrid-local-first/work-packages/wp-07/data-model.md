# WP-07 | Data model proposals

Two decisions that everything after them depends on: how a right that does not expire is stored, and how a price is versioned. Both are proposals. Neither is applied, and neither closes an owner decision.

## 1. What the resolver reads today

Four inputs, all read per resolution in `server/src/modules/entitlement/entitlement.repository.ts` (`findInputs`):

| Input | Table | Term | Who writes it |
|---|---|---|---|
| The plan's keys | `plans.module_keys` (`String[]`) | Unbounded, but the plan is one row a clinic points at | A platform administrator, and migrations that append to it |
| An override | `tenant_feature_overrides` (`enabled`, `reason`, `ends_at NOT NULL`, unique per clinic and key) | Always bounded | A platform administrator |
| The clinic's specialties | `organization_specialties` → `specialties.module_keys` | Unbounded | The clinic at setup, and an administrator |
| A global flag | `feature_flags` (`default_enabled`, `starts_at`) | Unbounded or started | A platform administrator |

`tenant_limit_overrides` is the same shape as the override for a limit: `ends_at NOT NULL`, unique per clinic and limit key.

The gap is therefore narrow and specific: **there is no source whose term is unbounded and whose origin is a purchase.** The plan is unbounded but it is not a purchase and it is not per capability. The override is per capability but it always expires.

## 2. The permanent right

Three shapes, with what each one costs.

### Option A · Make `tenant_feature_overrides.ends_at` nullable

The smallest schema change, and the wrong one.

- An override is an exception an operator sets with a reason, a setter and an expiry. Making the expiry optional makes an operator's exception and a customer's purchase the same row, and the resolver can no longer tell them apart.
- Revoking a purchase and switching a key off become the same operation, so the audit trail says one thing and the clinic's contract says another.
- `findInputs` filters `ends_at: { gt: now }`, and the stamp hashes `ends_at`. A null enters both, and the injectivity the stamp is built on has to be re-proved for a value that is not a timestamp.
- It answers "can a right not expire" and not "what did this clinic buy".

### Option B · A grant table beside the overrides

One new table, read as a fifth input, leaving every existing source exactly as it is.

| Column | Type | Why |
|---|---|---|
| `id` | uuid | |
| `organization_id` | uuid, not null | The tenant; the policy applies, and it is KEEP for the clinic's export |
| `feature_key` | varchar(80), not null | A key from `FEATURE_KEYS`, never free text |
| `kind` | enum: `permanent`, `recurring`, `trial`, `free`, `promotional`, `temporary`, `manual` | Master §9.4's eight kinds minus bundles, which are a group of rows rather than a kind |
| `scope` | enum: `organization`, `branch_allowance`, `installation`, `device` | Master §9.3's scope column, so a grant can be an allowance rather than a capability |
| `starts_at` | timestamptz, not null | |
| `ends_at` | timestamptz, **nullable** | Null means no expiry, and only `permanent` may be null |
| `origin` | enum: `order`, `manual`, `migration` | Where the right came from |
| `origin_ref` | varchar(120), nullable | The order line or the audit reference |
| `version_rights` | varchar(80), nullable | A licence tied to a software version, kept separate from the machine |
| `revision` | int, not null | The revision of the grant, so a change is a new row rather than an edit |
| `superseded_by` | uuid, nullable | The row that replaced this one |
| `reason` | varchar(500), not null | Why it exists, which an audit reads |
| `created_by` | uuid, nullable | |

Constraints that carry the meaning:

- `CHECK (kind = 'permanent' OR ends_at IS NOT NULL)`: only a permanent grant may be unbounded, so the nullable column cannot become a shortcut for "an override without an expiry".
- A partial unique index on `(organization_id, feature_key, scope)` where `superseded_by IS NULL`, so a clinic holds one live grant per capability and scope, and history is kept by superseding rather than deleting.
- A foreign key to the organisation, and the tenant policy, like every clinic table.

What the resolver does with it, in master §9.8's order: stage 4 unions the live grants, stage 5 keeps the intentional customer disable separate, stage 6 checks the dependency graph, and a grant that has ended is read as held-but-inactive rather than absent, which is what makes reactivation restore access without rebuilding a record.

### Option C · A commercial order as the only record

No grant table: the order line is the right, and the resolver reads orders.

- It ties a right to a payment, so a manual grant, a migration and a promotional right each need a fake order.
- It cannot express a scope or a version right without widening the order.
- It makes every resolution read a commercial document, which is the one thing §9.9 says must not sit on the clinical path.

### Recommendation

**Option B**, for the reason the mapping in `spec.md` §3.3 gives: a capability is what the resolver already understands, and a right is a capability with a term and an origin. Option B adds one source without changing the meaning of any existing one, keeps an operator's exception and a customer's purchase distinguishable, and lets a lapsed grant be held rather than deleted. Which of the eight kinds may be unbounded, and what a refund does to one, is the owner's decision (`spec.md` §10, decision 1 and decision 4); this shape survives every answer to it, which is the most a proposal can claim.

## 3. The dependency graph

The registry is one file and one constant, and dependencies belong beside the capability rather than in a table.

```ts
export interface ModuleDefinition {
  key: string;
  kind: ModuleKind;
  specialty: ModuleSpecialty;
  resources: readonly string[];
  name_key: string;
  /** Keys that must be entitled before this one can be granted or bought. Never itself, never a cycle. */
  requires?: readonly string[];
}
```

- Validated at startup: an unknown key, a self-reference and a cycle are all refused, which is the same pattern `config/modules.ts` already uses for resources.
- `server/tests/architecture/modules.test.ts` gains the graph case, so a capability added without its prerequisite fails there rather than at a customer.
- The refusals: at purchase (the console shows the prerequisites before the order), and at grant (a manual grant naming a capability whose prerequisite is absent is refused, not silently ineffective).
- Master §9.3's table is the source the graph is transcribed from, and COMM-03 asserts the two agree row for row.

## 4. The offer revision

T130's table, sketched only. An offer is immutable once issued; a change is a new revision.

| Column | Why |
|---|---|
| `product_key` | What is sold: a set of `feature_key`s plus a `scope` |
| `revision` | Immutable, monotonic per product |
| `price_minor`, `currency`, `minor_unit_scale` | Money as integers in the currency's own scale, never a float |
| `effective_from`, `effective_to` | A quote outside its window needs a fresh one |
| `market`, `tax_basis`, `rate_version`, `rounding_rule` | Master §9.9's list, each a value the document must reproduce |
| `term` | One-time, monthly, yearly, trial |
| `bundle` | A group of product keys, with no allowance counted twice (§9.8 stage 4) |

The order line, the invoice line and the credit line each snapshot the fields they were issued with, so a historical replay reads its own row rather than the offer. That is what makes an exact credit possible: the credit is computed from the snapshot the payment was made against, not from today's price.

## 5. What this document does not decide

- Which grant kinds may be unbounded, and whether a permanent right is tied to a version or a machine.
- What a refund does to a permanent right.
- What grace a lapsed recurring grant gets.
- Whether a trial is a grant kind or the clinic status it is today (`organizations.trial_ends_at`).
- Any price, currency, tax rate or rounding rule.

Each is a decision the owner makes; `spec.md` §10 lists them with the task that waits on each.
