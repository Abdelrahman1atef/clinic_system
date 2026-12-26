# WP-09 | Acceptance for T090

Companion to [`spec.md`](spec.md) and [`tasks.md`](tasks.md). Automated only; OD-40 approves the §32 method, and no browser round or execution is authorized.

## 1. ADMIN-05 · Every privileged operation leaves attributable evidence

1. **Coverage.** Walk the platform router (`/api/v1/platform`). Every route has an entry in `PLATFORM_AUDIT_REGISTRY` that is not `skip`, unless it appears on a short list of session plumbing with its reason. Adding a route without an entry fails.
2. **No secrets in the log.** Every entry's `fields` allow-list names no field whose name suggests a secret (`password`, `token`, `secret`, `code`, `recovery`, `key`, `credential`). The list is checked by name, and the audit writer's behaviour - drop anything not listed - is asserted by a case that posts a body with an unlisted field and reads the entry back.
3. **Attribution.** A recorded entry carries the administrator's id, the action, the target type and id where the rule names one, and the organisation where it names one.
4. **Refusals are recorded.** A call refused by `requirePlatformPermission` (403) is recorded with its actor and action, so an attempt is visible and not only a success.
5. **Step-up.** Every route on the destructive, financial and identity-resetting list carries `requireStepUp`; the list is asserted over the route table, not counted by call sites.

## 2. ADMIN-04 · Ordinary platform administration cannot expose medical data

Two suites, because the exclusion has two sides: what an answer carries, and whether the route exists at all.

1. **No clinical resource.** No path under `/api/v1/platform` in the generated router table (`docs/api/openapi.json`) names a chart, encounter, prescription, diagnosis, clinical note or visit document - checked over the table rather than by inspection. `server/tests/platform/medical-exclusion.test.ts` (T090-04).
2. **A floor, so an empty router cannot pass.** The same suite asserts 100+ platform paths, with `/tenants`, `/tenants/{id}` and `/admins` named among them, so a router that lost its mounts fails rather than passes. It first exercises the pattern against the clinic API, which does carry these resources, so a pattern that matched nothing cannot pass here while proving nothing there.
3. **Absent at runtime, not refused.** Thirteen clinical paths answer 404 as `platform_owner` - the most privileged role, so a 403 from lower in the chain cannot stand in for the route not existing. This is the half the permission matrix cannot make: a guarded clinical route would pass a matrix replay and fail this.
4. **No answer carries clinical content.** `server/tests/platform/no-patient-data.test.ts` (027 T056, FR-031, SC-004) seeds a clinic with sentinel values in every patient-side field, calls every platform GET as an owner, and asserts neither the sentinels nor the patient-side key names appear in any answer, CSV or platform audit entry. It iterates the routes that exist, so it cannot catch a route that does not; that is what items 1-3 are for.
5. **Support sessions remain the only path to a clinic's screens**, consented and terminated (`server/src/modules/support-access/`, `support-session/`). Not asserted by T090-04: the consent and termination cases live with those modules, and this suite only proves that no platform route reaches clinical rows with or without a session.

## 3. Regression that must stay green

| Area | Test |
|---|---|
| Platform permission matrix over every route | `server/tests/platform/matrix.test.ts` |
| Auth matrix | `server/tests/architecture/auth-matrix.test.ts` |
| Tenant isolation, so the console cannot read a clinic's rows | `server/tests/architecture/tenant-scope.test.ts` |
| The console's own screens | the `admin/` build and its tests |

## 4. Performance budgets

None for this task: it adds tests and a registry correction, and no route's behaviour changes. A budget here would be a number without a measurement, which OD-40 does not permit.

## 5. Security and privacy

- The audit writer's allow-list is the only thing standing between a request body and the log; the test in §1.2 is the guarantee, not the comment above it.
- No new permission key is proposed, so no role gains a capability by this task.
- The medical exclusion is asserted, not assumed, and it is asserted against the router the server actually mounts.

## 6. Release gates

1. ADMIN-04 and ADMIN-05 have run records naming the SHA they ran against.
2. `server/tests/platform/matrix.test.ts` and the auth matrix are green on that SHA.
3. The registry correction is reviewed for what it says about the factor routes, because that sentence is what a future reader will trust.

## 7. Blocked, and named as blocked

| Item | Why | What closes it |
|---|---|---|
| OPS-10 hosted walk (T020) | The owner's hosted environment; it is a walk, not a test | The owner's run, `EV-T020-nn-OPS-10` |
| Per-administrator scopes | Not required by any traced requirement, so not built in T090 (`spec.md` §3.3, §6) | A future requirement, which the recorded additive shape makes a column and a check rather than a redesign |
| Per-administrator passkey enforcement | Not required by any traced requirement; `passkey_required` is one global setting and stays so (`spec.md` §3.4) | A future requirement, which the recorded override makes one column and one lookup |
