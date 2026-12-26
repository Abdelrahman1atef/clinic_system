# WP-09 | Platform permissions and audit controls (T090)

Draft downstream specification, 2026-12-25. Written against `dab5d17`. The [frozen master](../../master-plan-r3.md) §§8, 26, 28–33 and 38–40, the [central register](../../progress-register.md) and the [package prompt](../../agent-prompts/WP-09-super-admin-customer-controls.md) govern this package. This file is the §39 template filled for WP-09's T090 only; T032, T083–T085, T091 are the rest of the package and are not covered here.

**Status: Specified.** The four documents of this set are `spec.md`, `plan.md`, `tasks.md` and `acceptance.md`. Specification only: no implementation, no deployment, no proof run, no browser round.

**Read the surfaces as they are today, not as the matrix document describes them.** Three changes landed this week that move exactly the places this task is about: the second factor was removed on hosted and in the platform console (owner decision of 24 December, #694 and #702), the console gained passkeys with a `passkey_required` setting, and `touchLogin`, the failure counter and the passkey prompt went with the factor. A matrix read from an older document would be wrong here, so §2 was read from the source at `dab5d17`.

## 1. Objective and boundaries

**Business value.** A platform operator can see every clinic and can change what a clinic is allowed to do. That is a position of trust with two failure modes: an operator reaching clinical data they have no reason to see, and a privileged action that leaves no record of who did it. T090 makes both checkable: every platform route has one permission key and one audit action, step-up is required where the action is destructive, and the exclusion of medical data is a rule the code enforces rather than a sentence in a policy.

**Master trace.** Task T090. Gap: G53 (platform authorization and medical privacy, P0). Suites: ADMIN-04 (ordinary platform administration cannot expose medical data), ADMIN-05 (all privileged operations create attributable audit evidence). Requirements: FR-022, FR-025–FR-028, FR-043–FR-045, FR-047–FR-049, FR-051, FR-052. **Of those, three are this task's own: FR-022 (platform authorization), FR-051 (audit of privileged administrative actions) and FR-052 (no ordinary platform access to medical records).** The rest are cited by the package prompt because T090 is a prerequisite for them; they belong to T083–T085 and T091 and this task neither implements nor judges them. Decisions reviewed: OD-01, OD-02, OD-19, OD-31, OD-42.

**Included.** The permission catalogue and role matrix; the step-up rule and where it applies; the audit registry and what it must cover; the scope restrictions that keep support work inside its remit; and the medical-data exclusion as an enforced boundary.

**Excluded.** The tenant-side permission matrix (`server/src/modules/permission/`, WP-12/WP-21 territory), the commercial grants T083 owns, the customer profile T084 owns, health monitoring T085 owns, and every other package's screens. No new role is proposed: the four fixed roles are a decision the product already made.

## 2. Existing implementation

Read from source at `dab5d17`.

| Fact | Where |
|---|---|
| Four fixed platform roles, no editor: `platform_owner`, `platform_support`, `platform_finance`, `platform_viewer` | `server/src/config/platform-permissions.ts:7` |
| **43** permission keys in one catalogue, from `overview:read` to `tenants:domains` - 43 entries, 43 unique; the array opens at line 10 and closes at line 59 | `platform-permissions.ts:10-59` (`PLATFORM_PERMISSION_KEYS`) |
| Each role's key set is a literal list; `platformCan(role, key)` is the only decision point | `platform-permissions.ts:63-80` |
| Every platform route carries its key through `requirePlatformPermission`, and the key is attached to the request for the audit entry | `server/src/middleware/platform-role.middleware.ts:10-18` (`PLATFORM_PERMISSION` symbol) |
| The matrix is replayed against every platform route by a test | `server/tests/platform/matrix.test.ts` |
| Step-up exists as its own gate and **43 platform routes carry it**. The 59 lines that mention `requireStepUp` are 15 imports, its one definition, and those 43 registrations - the 43 is the fact, the 59 is a grep count | `requireStepUp`, `server/src/middleware/`; `POST /auth/step-up` |
| Every platform route has an audit action in one registry, with an **allow-list** of body fields so a secret cannot reach the log | `server/src/modules/platform-audit/platform-audit.registry.ts` (`PlatformAuditRule`, `PLATFORM_AUDIT_REGISTRY`) |
| Audit reading is narrower than audit writing: only `platform_owner` reads every entry | `platform-permissions.ts:83` (`PLATFORM_AUDIT_READ_ALL`) |
| An administrator is a separate principal from a clinic user, with its own password, factor and passkeys | `model PlatformAdmin` `server/prisma/schema.prisma`, `server/src/modules/platform-auth/` |
| Support access to a clinic is a session with consent and a term, not a role | `server/src/modules/support-access/`, `support-session/` |

**What is missing or now inaccurate, confirmed by reading:**

| Finding | Detail |
|---|---|
| **The audit registry still describes the removed second factor** | `platform-audit.registry.ts` lists `POST /auth/factor/setup`, `confirm` and `verify` as audited actions. The routes are still mounted (#694 deleted nothing, so reversal is one line), but no sign-in reaches them any more: a code with no challenge issues no token. An audit action that can no longer happen is not a defect, but a reader cannot tell from the registry whether the factor is live. |
| **Passkeys are audited but the setting is one field** | `PUT /settings` keeps only `passkey_required` in `changes`; `passkey_add` keeps `name`. Whether that is enough for ADMIN-05 is a question this task must answer rather than assume. |
| **No per-administrator scope exists** | `PlatformAdmin` carries a role and nothing else: no tenant list, no branch list, no "this operator may only see clinics in one country". The only narrowing is the role's key set plus the audit-read rule. That is a fact about the code, not a gap in it: no traced requirement asks for a per-administrator scope (§3.3), and the four roles plus the matrix are the control the product chose. |
| **Medical-data exclusion is enforced by absence, and the test that exists checks the answers, not the routes** | The platform API has no route that returns a chart, an encounter or a prescription; the exclusion holds because those routes do not exist. A test named for it does exist - `server/tests/platform/no-patient-data.test.ts` (027 T056, FR-031, SC-004) seeds a clinic with sentinel values in every patient-side field and asserts no answer, CSV or audit entry carries one. What no test asserts is the absence itself: that the route table names no clinical resource, that the platform router cannot shrink unnoticed, and that a clinical path is absent at runtime rather than refused behind a permission check. That is what ADMIN-04 still asks for, and T090-04 adds it. The earlier version of this row said no such test existed; that was written from the route table and was wrong. |

## 3. Required changes

1. **Audit coverage made checkable.** A test that every route under `/api/v1/platform` has a registry entry (not `skip`) unless it is on a short, justified list, and that every entry's `fields` allow-list names only non-secret fields. The existing `matrix.test.ts` covers the permission side; this is its audit twin.
2. **Step-up stated as a rule.** Which actions require it (destructive, financial, identity-resetting), asserted over the route table rather than by counting call sites - the count is what let 43 routes pass for "59 places".
3. **Per-administrator scoping: decided out of T090, and why.** No traced requirement asks for it. FR-022 is platform authorization, which the matrix already is; FR-051 and FR-052 are audit and exclusion; FR-043 is unified customer profiles and FR-044 independent customer and operational states, and neither is a scope. G53's two halves - authorization and medical privacy - are the matrix and the exclusion test. So this is not an open owner decision dressed as one: **the answer is that T090 does not add per-administrator scopes**, and §6 records what would happen if the product later asks for them.
4. **Passkey enforcement stays platform-wide, stated as a decision.** `passkey_required` is one global setting (`server/src/modules/platform-settings/platform-settings.service.ts:3-14`), enforced where sign-in reads it, and audited as `settings.update` with `passkey_required` in the allow-list. T090 specifies that, and records the per-administrator override as the additive path if one is ever asked for - it is a console-capability question with a known default, not an owner decision.
5. **Medical-data exclusion named as a test, on the side that was missing.** ADMIN-04 becomes a test that asserts the platform API exposes no clinical resource: no path under `/api/v1/platform` in the generated router table names a chart, encounter, prescription, diagnosis, visit document or clinical note, with a floor so a router that lost its mounts cannot pass, and thirteen clinical paths answering 404 at runtime as `platform_owner`. It joins, rather than replaces, `no-patient-data.test.ts` (027 T056), which proves the content side: no platform answer carries a patient-side sentinel or key name. The two catch what the other cannot - a new route returning clinical rows for a clinic nobody seeded, and a route that exists but is guarded rather than absent.
6. **The registry tells the truth about the factor.** Either the factor routes are removed from the registry with a note that they are unreachable, or they stay with a comment saying so. Silence is the one option this specification rejects.

## 4. Dependencies

| Dependency | What T090 takes | State |
|---|---|---|
| T005 (WP-23) | Governance: what an audit entry must contain to be attributable | Confirmed as documentation |
| T020 (WP-02) | The hosted profile the console runs against | Code-complete, **OPS-10 walk open** — §6 |
| T091 (WP-09) | The acceptance that consumes this task's evidence | Not started |
| WP-21 | The security regression suite that will carry the exclusion test | Not started |
| WP-08 / WP-26 | Signed policy delivery and the control plane that consume the same permission keys | Not started |

## 5. Local tasks

Order and evidence are in [`tasks.md`](tasks.md). Summary: the registry correction, the audit-coverage and step-up tests, the medical-data exclusion test, and the decision that per-administrator scopes are not in this task.

## 6. Assumptions, blockers and decisions

| Item | Kind | Unresolved |
|---|---|---|
| OPS-10 hosted walk (T020) | **Blocker, inherited** | Every hosted claim about the console is an assumption until the owner walks it. |
| Per-administrator scopes | **Decided here: not in T090**, and swept on 26 December 2026 | No traced requirement asks for one, and reading FR-043/FR-044 as if they did is a misreading this document corrects rather than a decision it defers. If the product later wants an operator limited to some clinics, the change is additive and known: a nullable scope column (or a `PlatformAdminScope` table) read in `requirePlatformPermission` beside `platformCan`, defaulting to no scope so every current administrator keeps every key they have. That is a future item, not a blocker, and choosing it now would build a control nobody has asked for. **Swept 26 December 2026 (T090-05):** every document in this package - `spec.md`, `plan.md`, `tasks.md`, `acceptance.md` - was searched for a claim that a per-administrator scope exists. None does: the only mentions are this decision, the fact in §2 that `PlatformAdmin` carries a role and nothing else, and `plan.md`'s note that the permission catalogue changes only if a scope decision lands. The acceptance criterion is met as written, and nothing in the package has to be corrected to meet it. |
| Is the matrix the right granularity? | **Decided here: yes, for now** | Four fixed roles and 43 keys is a coarse control, but it is the control the product chose, it is replayed against every route by a test, and nothing in this task's requirements asks for finer. A finer model is a product decision with its own specification. |
| Is `passkey_required` platform-wide or per-administrator? | **Decided here: platform-wide** | `platform-settings.service.ts` calls it "the platform's global settings. Today one: `passkey_required`", stored as one row and audited through `setAuditContext`. No traced requirement asks for per-administrator enforcement, so T090 specifies it as it is: one switch for the console. If a future requirement asks for one administrator to be held to passkeys, the additive path is a per-administrator override read where `passkeyRequired()` is read today, defaulting to the global value - one column and one lookup, no change to the setting itself. |
| Should the factor routes be removed from the registry? | **Open, engineering** | They are unreachable but mounted; the specification requires the registry to say which. |
| OD-19, OD-31, OD-42 | **Owner decisions** | Reviewed for applicability: none of them changes this task's scope, and none is closed here. |
