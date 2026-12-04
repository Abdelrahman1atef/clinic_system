# Visit responsibility and action authorization — analysis and proposed plan

Date: 2026-12-04. Status: analysis complete; proposed policy, not implemented or an amendment to the authoritative specification. No hosted account grants were inspected and no runtime reproduction was performed.

## Intended outcome

For one care episode, receptionist R1 handles its front-desk work and assigned provider D1 handles its clinical work. Other employees, including Owner/Admin, cannot change the episode merely because they possess a broad permission. R1 does not gain clinical editing rights by being assigned. D1 does not gain cashier or administrative rights by being assigned.

Working assumption: responsibility belongs to the appointment/visit episode, not permanently to the patient. A later visit may have a different team. Existing authorized read access remains separate; this proposal restricts actions, not every view of the patient file. Strict interpretation: no automatic Owner/Admin write bypass or emergency override.

## Confirmed current behavior

| Evidence | Meaning |
|---|---|
| MVP §20, encounter rows; `server/src/config/permissions.ts:68–79` | Owner/Admin have full encounter update scope; doctors normally have own scope. Receptionists have appointment and intake work, not clinical visit creation/update by default. |
| `encounter.service.ts:getEncounter` and `getEncounterForAction` | Own scope checks provider identity; full scope does not. Writes additionally require branch membership. Neither checks an assigned receptionist. |
| `encounter.service.ts:createEncounter` | Caller must be a provider. Appointment-based creation checks appointment read scope and branch, then copies its provider. There is no unconditional requirement that caller equals the appointment provider. A broadly scoped provider can therefore start another provider's visit through this path. |
| `encounter.service.ts:updateEncounter` | Generic visit update accepts provider reassignment after provider/branch validation. Reassignment is not a dedicated handover operation. |
| `encounter.controller.ts:findingAccessOf` | Assistants with broad record-findings permission can reach in-progress branch visits. This is another deliberate exception incompatible with an exclusive two-person team. |
| `schema.prisma:Appointment` / `Encounter` | Creation attribution exists, but there is no explicit assigned-receptionist responsibility field. Encounter creator can be the doctor; appointment creator is not necessarily today's receptionist. |
| `role.middleware.ts:requirePermission` | Permission gates resolve effective grants on each request. They do not establish membership in a particular episode's care team. |
| `Encounter.tsx:canUpdate` | Main visit editing controls use a broad grant check. New action restrictions need to be reflected in server-provided capabilities and autosave behavior. |
| `encounters/workflow.test.ts` | Existing tests explicitly expect Owner reopening to succeed and generic provider reassignment to succeed. Current behavior is intentional under the existing policy. |

This is a policy mismatch with the owner's requested workflow, not evidence that authentication or tenant isolation has failed. A normal doctor with own scope is already denied another doctor's encounter; investigate effective grants if such a doctor can edit it. A create grant by itself is not an update grant.

## Proposed action matrix

Every allowed action still needs its original permission, organization/branch access, and valid state. Assignment never grants a missing permission.

| Action | Assigned receptionist R1 | Assigned doctor D1 | Other staff, including Owner/Admin |
|---|---|---|---|
| Episode scheduling, arrival, permitted desk intake | With appropriate grant and state | Only actions explicitly permitted to providers | Deny changes |
| Start clinical visit, notes, diagnoses, procedures | Deny | With appropriate grant and state | Deny |
| Complete, cancel clinical visit, reopen, follow-up clinical decisions | Deny | With appropriate grant and state | Deny |
| Prescribe or issue/correct/cancel clinical documents | Deny | With appropriate grant and professional eligibility | Deny |
| Collect payment, issue allowed desk billing actions | With separate financial grant and billing rules | Only if independently authorized for that action | Deny episode writes under strict policy |
| Read patient history or visit | Existing separately defined read policy | Existing separately defined read policy | Existing separately defined read policy |

Financial approval workflows, refunds, insurer allocations, and shared-patient updates require explicit action mapping before implementation: applying a blanket two-user restriction without that mapping could make existing workflows impossible. Accounting review can remain read-only. Shared allergies, medications, dental/perio charts, treatment plans, uploads, and patient demographics can affect several episodes; they cannot safely inherit ownership from an arbitrary current visit.

## Implementation sequence

1. **Finish the policy contract and endpoint inventory.** Amend MVP §6/§8/§9/§20 and affected billing, chart, prescription/document sections before implementation. Add a phase item and queue entry. Inventory each write reachable from appointment, visit, patient hub, and child-record IDs, including indirect/background writes. Record action, scope, responsible participant, state rules, and expected denial. Decide which shared-patient actions require an explicit episode context. The matrix above is the proposed default, not an implemented rule.
2. **Model responsibility explicitly.** Add an assigned receptionist to the episode's canonical appointment/team record and use the visit's provider as the clinical responsibility source. Define consistency for linked appointments and visits. Set receptionist from the authenticated desk workflow, never an arbitrary client actor ID. Cover scheduled appointments, walk-ins, doctor-created visits, old visits, and missing/inactive staff. Never infer responsibility from the last editor. Backfill only when provenance is reliable; unresolved episodes need a visible assignment-resolution path, not a broad-access fallback.
3. **Add one server authorization policy.** Require grant AND episode responsibility AND organization/branch AND state. Separate read lookup from action authorization. Deny by default, including full-scope Owner/Admin. Integrate at service entry points, not just routes or UI. Preserve the existing 403/404 information-disclosure conventions. Return per-record action capabilities and useful translated explanations for authorized readers.
4. **Close start and handover paths.** Require the appointment's assigned doctor to start its clinical visit. Remove provider/team changes from ordinary updates. Provide explicit audited handover operations: record old/new staff, reason, actor and time, and revoke the old participant immediately. A proposed default is outgoing participant initiation and incoming participant acceptance; administrative reassignment, absent-staff recovery, and unresolved legacy episodes need a deliberately defined management-only assignment mechanism. Such a mechanism must not confer clinical editing rights or allow self-assignment to evade restrictions. No implicit override.
5. **Cover every related module.** Review appointments/statuses, intake via both parents, findings, procedures/removal, charts/perio, treatment plans, prescriptions, visit documents and provider assets, uploads, billing/no-charge/extra costs, payments/refunds/credits, messages, and patient-history mutations. Trace a child ID to its episode before authorizing. Existing chart, prescribing, financial, and immutable-document safeguards remain additional requirements. System jobs keep narrowly defined system authority and cannot become a user-facing bypass.
6. **Make assignment checks atomic with writes.** Recheck responsibility and state inside the committing transaction or through guarded writes using the same episode lock/version as handover. Concurrent reassignment must invalidate pending notes/autosave and child writes. Preserve existing stale-write protection; the new policy complements it.
7. **Update the client.** Use server capabilities on appointment lists, Today/waiting room, visit pages, hub actions and dialogs. Show responsible employees and explain read-only access. Stop autosave when authority is revoked and preserve unsaved text for recovery. Recheck server authority on every request; hidden buttons are not enforcement.
8. **Verify automatically and release in order.** Add API integration tests for every matrix row and child endpoint, then client tests for controls/autosave. Run relevant RBAC, branch/tenant isolation, clinical, intake, billing, document and prescription regressions plus typechecks/lint/build and migration checks. Use isolated PostgreSQL on port 5434, one test process at a time. No browser test rounds. Deploy additive schema/backfill and compatible API before the client; document unresolved assignments and rollback behavior. Do not roll back authorization silently to permissive access.

## Required acceptance scenarios

- R1 assigns the episode to D1. R1 can do authorized desk work; D1 can do authorized clinical work. Neither inherits the other's professional/financial powers.
- R2 and D2 cannot start or mutate the episode; explicit broad grants, combined roles, and Owner/Admin status do not bypass responsibility.
- Appointment changes cannot redirect an active clinical visit or change its provider through a side route. Clinical cancellation and appointment cancellation have explicit, consistent ownership rules.
- Denials hold for direct HTTP requests, guessed diagnosis/procedure/document/payment IDs, alternate parent URLs, bulk routes and imported child links. No data changes, side-effect jobs or misleading successful audit entries occur after a denial.
- Assistant branch-wide findings access cannot bypass the exclusive team rule. Assistants require a later explicit team policy if the clinic wants that workflow.
- Authorized read access does not imply write or export/send/print authority; each of those actions receives its own documented decision.
- After accepted handover, old staff lose action rights, new staff gain only their permitted actions, and existing clinical authorship and issued signatures remain unchanged.
- Concurrent handover and autosave/issue/payment cannot commit under stale responsibility. Unauthorized users cannot self-assign through any generic edit or handover endpoint.
- Old/unassigned episodes, walk-ins, absent/deactivated staff, cancelled/completed visits and a later visit with a different doctor behave predictably without locking the entire patient permanently to R1/D1.

## Practical explanation

Today the question is mostly: “Does this employee's role allow editing visits, and is this within their scope?” The required question is: “Does this employee have the permission AND responsibility for this particular visit AND authority for this specific action?” Changing only role checkboxes cannot fully establish that rule.
