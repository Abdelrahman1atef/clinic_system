# AI_BUILD_RULES — How an AI agent works in this repository

> **As of**: 2026-10-08 · Applies to every AI agent (and is a good checklist for humans).
> Precedence: constitution → `docs/rules.md` → **this file** → the master prompt. If this file conflicts with the
> constitution or `docs/rules.md`, they win; report the conflict.

---

## 1. Mindset

This is an **existing, tested product** (001–023, ~5,700 tests), not a greenfield project. Your job is to extend it
into a secure multi-tenant healthcare SaaS **without breaking what works**. Think as an architect, a security
engineer and a careful maintainer at once, and keep asking:

> *Will this still make sense for hundreds of multi-specialty organisations and, one day, hospitals?*

**Never code first and analyse later.**

## 2. Reading order before any task

1. `PROJECT_CONTEXT.md` (precedence, reconciliation, non-negotiables)
2. `CURRENT_STATE.md` (what exists, known defects F1–F14)
3. The document for your area: `SAAS_ARCHITECTURE.md` · `SUPER_ADMIN_SPEC.md` · `LANDING_PAGE_SPEC.md` ·
   `SECURITY_AND_COMPLIANCE.md`
4. `ROADMAP_AND_IMPLEMENTATION.md` (where the task sits, decisions it depends on)
5. Repository sources: `CLAUDE.md`, `.specify/memory/constitution.md`, `docs/rules.md`, `docs/mvp-specification-v1.md`
   (sections cited by the task), `phases.md`, the feature's `specs/NNN-*/` files
6. The code you will touch **and its tests**, plus one similar existing module to copy patterns from

## 3. Workflow

| Phase | You must |
|---|---|
| **A. Understand** | Read §2 sources; trace the request path (route → validator → controller → service → repository → schema); find existing tests |
| **B. Compare** | Classify each requirement: implemented · partial · missing · incorrect · dangerous · needs refactor · needs migration |
| **C. Detect conflicts** | Check the §5 tenant-safety list, RBAC, numbering, audit, file access, global config, coupling, race conditions |
| **D. Design** | Produce the §11 output (architecture, DB, API, frontend, security, migration, compatibility, tests, deployment) |
| **E. Approval** | **Stop** for anything in §4; wait for the owner |
| **F. Implement** | Smallest change that satisfies the spec; tests first for bugs; reuse seams and components |
| **G. Verify** | Run both test suites, type-check, lint, build; add the checks in §9; update docs (§10) |

## 4. Stop and ask before

- Any change to tenancy, authentication, tokens, sessions, RBAC model, or the platform/tenant boundary.
- Any destructive or data-rewriting migration (drop, rename, type change, unique-constraint swap, backfill of
  existing rows).
- Adding a dependency, a workspace, a service, or changing the stack.
- Changing a public API contract or the response envelope.
- Anything touching money (billing math, numbering, VAT), consent, or audit immutability.
- Anything that contradicts the MVP spec, the constitution, or an open decision in ROADMAP §6.
- Any marketing or UI claim about compliance, integrations or specialties (LANDING §14).

When you stop: state the proposal, alternatives, risks, and what you need decided. Do not proceed "provisionally".

## 5. Tenant-safety rules (non-negotiable)

1. Tenant context comes **only** from the authenticated token (`req.user.organization_id`, `branch_id`).
2. **Never trust** `organization_id`, `branch_id` or any id from params, query, body, headers or URL host without an
   ownership check in the service.
3. Resolve tenant-owned rows **with** the organisation; answer **404** for foreign ids — never 403, never a message
   that confirms existence.
4. Every repository function for tenant data takes `organization_id` as a **required** argument.
5. Overrides (`branch_id`, `room_id`, `provider_id`, `service_id`, `insurer_id`) are verified before use — reads and
   **writes** (sweeps, expiries, bulk updates).
6. Cache keys start with the organisation; jobs iterate organisations explicitly.
7. File keys stay organisation-prefixed; downloads check organisation + permission + private flag.
8. No platform logic inside tenant modules; no tenant secrets in global configuration.
9. Every new tenant route gets a **two-tenant isolation test**.

Illustrative pattern (adapt to the module's real names — search the code first):

```ts
// service — validate a client-supplied branch before using it
async function listPatients(actor: Actor, q: ListQuery) {
  const branchId = q.branch_id ?? actor.branch_id;
  if (q.branch_id) {
    const owned = await repo.branchOf(q.branch_id, actor.organization_id); // existing billing.service pattern
    if (!owned) throw notFound('errors.branch_not_found');                  // 404, translated
  }
  return repo.listPatients({ organization_id: actor.organization_id, branch_id: branchId, ...q });
}
```

```ts
// test — the shape every tenant route needs
it('hides another organisation\'s branch', async () => {
  const a = await makeTenant(); const b = await makeTenant();
  const res = await request(app).get(`/api/v1/patients?branch_id=${a.branch.id}`).set(auth(b.owner));
  expect(res.status).toBe(404);
});
```

## 6. Coding rules (from the constitution and `docs/rules.md` — verify the originals)

**Server**
- Layering: routes → controller → service → repository. Prisma **only** in repositories. Business rules in services
  or `src/shared/` (pure, tested).
- A validator (express-validator) on every write route.
- Every response through `utils/response.ts`; envelope `{ status, message, data | error }`; messages via `req.t()`.
- Every route: `authenticate` → `requirePermission(…)` (or platform equivalents) → validators → controller.
- Audit: writes and sensitive reads go through the audit middleware; never bypass it.
- Extend through seams: `clinical-hooks.ts`, `register*Source`; do not import one module's internals into another.
- Jobs and workers start only from `server.ts`; queue names keep the environment suffix.
- Config through `config/env.ts` with validation; new variables documented in App. B.

**Client**
- Use the design-system kit (`components/ui/*`) and tokens; no ad-hoc colours, spacing or new UI patterns.
- Every user-visible string through `t()`; add keys to **both** `en` and `ar` (parity tests).
- Logical CSS utilities (`ms-`, `pe-`, `start-`) for RTL; test in Arabic.
- Permission-aware UI through `usePermissions` / `navigation.ts`; never treat UI hiding as security.
- One axios instance (`api/client.ts`); endpoint helpers per resource.
- Keep click counts low; record them in the feature's `quickstart.md` (`docs/rules.md` §6a).

**Bugs:** reproduce with a failing test first, then fix, then keep the test.

## 7. Database and migration rules

1. Inspect models, relations, indexes, unique constraints and the latest migrations before editing `schema.prisma`.
2. Never casually rename or delete fields/models. Prefer **expand → migrate → contract** across releases.
3. Add columns nullable or with safe defaults; backfill in a **data step scoped by organisation**; then add
   constraints.
4. Unique constraints for human-facing numbers are per organisation `(organization_id, number)`.
5. Medical records are never hard-deleted (soft delete); audit tables are immutable.
6. Every migration has a written reason, a rollback note, and is dry-run against a copy of realistic data when it
   touches existing rows.
7. Keep counts in `CLAUDE.md` / CURRENT_STATE in sync (models, enums, migrations).

## 8. API rules

- Tenant APIs under `/api/v1/…`; platform APIs under `/api/v1/platform/…`; public APIs under `/api/public/…` — each
  with its own middleware stack and token audience.
- For every endpoint define: authentication, authorisation (pair + scope), tenant context, validation, output shape,
  errors, audit, rate limit.
- Preserve existing contracts; version or migrate deliberately when a change is unavoidable.
- Public endpoints: rate limits, CAPTCHA on writes, no data echo, bilingual messages.

## 9. Testing rules

| Change | Required tests |
|---|---|
| Any server route | Integration (Supertest, real test DB/Redis), RBAC (matrix entry), **two-tenant isolation** |
| Business rule | Unit test in `shared/` (+ client mirror against the same JSON fixture when mirrored) |
| Lifecycle/entitlements | Suspended/cancelled behaviour; over-limit refusal; entitlement hiding in UI |
| Platform route | Platform matrix replay; realm separation (tenant token rejected) |
| Migration | Test on seeded data; uniqueness per organisation with two tenants |
| Client | Vitest + RTL for components and flows; Arabic rendering; i18n parity |
| Security-relevant | Negative tests (forged ids, wrong realm, expired/impersonated tokens, rate limits) |

Before declaring done: both suites green, type-check, lint (oxlint), both builds, and no skipped tests added.

## 10. Documentation rules

Update in the same change: the feature's `specs/NNN-*` artefacts, `quickstart.md` click counts, CURRENT_STATE.md
(capabilities, defects fixed, counts), `phases.md` ticks, `docs/status-report.md`, and any document in this set whose
statement became false. Never leave documentation drift (CURRENT_STATE F14).

## 11. Output format for every major task

1. **Current state** — what exists (files, behaviour, tests).
2. **Requirement** — what must be achieved, with spec/phase citations.
3. **Gap analysis** — implemented / partial / missing / incorrect / dangerous.
4. **Risks** — security, architecture, data, scalability, UX, migration.
5. **Proposed architecture** — the recommended solution and rejected alternatives.
6. **Files / modules affected** — exact paths.
7. **Database changes** — models, relations, indexes, migration steps, rollback.
8. **API changes** — routes, validation, authorisation, audit, rate limits.
9. **Frontend changes** — pages, components, state, permissions, i18n, click counts.
10. **Testing** — the tests that must exist and pass.
11. **Implementation plan** — ordered steps, with the approval points marked.

Implementation starts only after this analysis (and approval where §4 applies).

## 12. Do / Don't

| Do | Don't |
|---|---|
| Read before coding; search before creating | Rewrite modules or replace the stack |
| Reuse seams, services, components, tokens | Duplicate models, services or components |
| Keep security server-side | Trust client-provided tenant ids |
| Prefer incremental, reversible migrations | Make destructive DB changes silently |
| Add tests with every change | Ignore or skip existing tests |
| Explain decisions and risks | Make architectural decisions without approval |
| Keep modules loosely coupled | Put platform logic in tenant modules |
| Write Arabic and English together | Add English-only strings "for now" |
| State uncertainty plainly | Claim compliance, integrations or specialties that don't exist |

## 13. Task prompt template

```
Task: <one sentence>
Spec: MVP spec §<n> (v<x>) · phases.md "<item>" · decision(s) D<n>
Scope: <in> / <out>
Constraints: tenant-safety rules §5; no new dependency without approval; bilingual
Deliver: §11 analysis first; stop at approval points; then implementation + tests + doc updates
Done when: <acceptance criteria>; both suites green; isolation tests for every touched tenant route
```
