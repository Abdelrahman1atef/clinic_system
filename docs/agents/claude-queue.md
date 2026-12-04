# Claude queue — the owner's review gate

**What this file is (owner, 2026-11-09):** the one place to see every task that is not finished yet, what state it is in, and
what is left. When a task is finished, its entry moves, with the commit that finished it, to
[`claude-queue-done.md`](claude-queue-done.md) and is removed from here. So everything below is still open.

Codex, Claude or the owner may add a task (AGENTS.md §0a: a blocked agent writes one here and stops). Claude reads this file at
the start of every session and works the open tasks in order. The day-to-day order of branches and test runs is in
[`current-plan.md`](current-plan.md).

**Blocked** means any of: a Lane 3 rule (H1–H8) or the owner's "go" is needed; the task outgrew its lane while working; a
tool, permission, sandbox or network limit stopped the work; the local gate fails and the cause is outside the task; the
spec and the code disagree; the agent ran out of time or context.

## Status at a glance (updated 2026-11-30)

Nothing merges before its tests pass. Tests may run at any hour (owner, 2026-11-23: the test window is removed).

The clinic workflow batch is already integrated in `4bf843f5`. Follow-up verification on 2026-11-30: the visit-header collapse regression passed, and client typecheck/lint passed. Client shard 2 fails five `MyIncome.test.tsx` assertions because `Filling` occurs in both chart and table. Broad client test runs also emit jsdom `AggregateError`s and did not finish. Server tests are pending because the documented disposable `clinic_w0_pg` test database is not running on port 5434. Do not point the suite at port 5433.

| # | Task | Status | Done so far | Left |
|---|---|---|---|---|
| — | Doctor service-write permission exposes billing settings | **High priority · Local preview** | Separated the billing settings grant and redesigned Roles with searchable permission cards. 2026-12-04: added collapsible permission groups, expand/collapse all, and a clinical content group; 17 focused tests pass, client typecheck/lint pass | Owner review on localhost before push. The hosted doctor's effective invoice grants have yet to be checked. |
| 070 | Visit workflow refinements | **Automated verification complete** | Covered tooth checks, bilingual coverage note, audited service removal, report export updates and immutable provider assets | Planner review and reproduction of the original live print incident. |
| 071 | Click rows to open details across the clinic app and console | **Integrated on master** | Shared row behavior and screen rollout merged in `c7007517` | Any remaining automated verification |
| 072 | Shared waiting room and patient activity sounds | **Integrated on master** | Shared dashboard views and activity alerts merged in `0dbbe5b3`; overlap resolved in `64e706e7` | None for the requested feature |
| — | Printable ticket for a zero-fee follow-up | **Integrated on master** | Invoice-backed no-charge visit ticket merged in `eb132b94` | None |
| — | Manage selectable clinical content | **Integrated on master** | Settings entry and existing editor links in `1b79ace7` | 2026-12-04 local follow-up: all roles see every content tab and shared reference reads; writes remain permission-gated. Focused client verification: 39 tests pass; client/server typechecks and lint pass (existing warnings). Server integration verification waits for disposable PostgreSQL on port 5434. |
| — | Egypt medical rest recommendation and review notice PDF | **Implemented and verified locally** | Encounter action, issue and correction flow, and PDF exports are implemented. Focused server and client tests pass, and both migrations applied to isolated PostgreSQL. | Release the migrations and API before the client. See the [Egypt implementation plan](egypt-medical-rest-plan.md). |

## Open tasks (details)

### [ ] 2026-12-03 — Separate doctor service editing from billing access (high priority)

- Enabling `services:write` for a doctor shows Billing Settings in the sidebar. The settings page and its update API use the same permission, so the grant also allows changes to clinic-wide billing settings.
- The Invoices sidebar entry separately checks `invoices:read`. Check the affected doctor's effective grants to explain why invoice visibility appeared to change at the same time.
- Preserve service editing and existing invoice scopes. Add automated coverage for a doctor with service-write access and for an authorized billing settings editor.
- Local preview separates billing settings, provider fees, and billing discount approvals from service editing. Existing system Owners and Admins with service-write access receive the new grant through the migration. Invoice navigation continues to use Invoices Read.





### [ ] 2026-11-28 — Debounced autosave for visit complaint and notes

- **Asked by the owner (verbatim excerpts):** “save this action untill the test gate finish” and “to save the data with dispose to reduct the server over head from many requiest , make it save the data auto and save in queue to test”. The supplied sections contain `chief_complaint`, `clinical_notes`, and `examination_notes`.
- **Lane / status:** Lane 3 H1. The owner asked to start the queued tasks. Implemented locally on `codex/visit-finding-payment-display`. The focused client run passed 185 tests across six suites after synchronizing with `origin/master`.
- **What was done:** Amended MVP §9 rule 10 and added a two-second debounce around the existing versioned save. The manual save and pending-save guards still apply.
- **Next steps for Claude:** Finish the client gate before integration. Check that the final run covers debouncing, in-flight drafts, retries and the close and follow-up flows.
- **Automated coverage:** Verify rapid edits across the three fields produce one versioned request, a second edit made during a pending save is persisted without overlap, stale and failed requests preserve the draft, and manual Save, close and follow-up do not duplicate a write. Verify read-only visits never send autosave requests.

### [ ] 2026-11-24 — Finish feature 070 visit workflow refinements
- **Asked by the owner (verbatim):** "go", following the review of the 24 November clinic notes. Outstanding notes include "عايز أضيف ابشن حذف الخدمات الغير مدفوعة وليس فقط إلغائها", "اشعار المراجعة والتقرير عايزة تتظبط لانها مش شغاله", and "ومحتاجين مكان نضيف فيه ختم وامضاء محفوظة لمقدم الخدمة علي التقرير والوصفات الطبية".
- **Lane / why blocked:** Lane 3 H1/H4/H5/H6/H8, approval to start received. Sick-leave issuance still needs the country and counsel decision (MVP §29 VD4/VD8). Feature 074 reproduced and fixed the report API envelope failure. The other unfinished engineering work is listed below.
- **What was done:** documented MVP v1.68 and Phase 19 on the feature branch. Implemented waiting list context, clinical entry, patient history and scoped statement, invoice metadata/latest ticket, unpaid alerts, ordinary tooth-service duplicate protection and staff-chat feedback.
- **Where it stopped:** the implemented portions through `90700b57` were integrated in `64e706e7` at the owner's request. Targeted suites, typechecks, lint and client bundle gate passed. An earlier procedures rerun reported `Exceeded timeout of 20000 ms for a hook`; the isolated rerun passed 9/9. The 14 visit-document API tests passed without reproducing the live print incident.
- **Next steps:** Record planner review of the invoice issue lock, removal audit, and access to issued provider images. The review references and passing automated checks are in the [070 verification log](../../specs/070-visit-workflow-refinements/quickstart.md). The original live print incident still needs a reproducible visit state and error.
- **Commands it could not run:** the four client shards (`npx vitest run --maxWorkers=1 --shard=k/4`), and the remaining server suites for the touched modules. Focused command results are in the feature quickstart.


## Entry template (for new tasks; not a task)

```markdown
### [ ] YYYY-MM-DD — <task in one line>
- **Asked by the owner (verbatim):** "<the request as written>"
- **Lane / why blocked:** <lane; the rule or limit that stopped it, e.g. "Lane 3 H4 billing math" or "sandbox: no Docker">
- **What was done:** <files read or changed; tests written; findings>
- **Where it stopped:** <branch `codex/<slug>` or "nothing committed"; last commit; failing command and its first error line>
- **Next steps for Claude:** <what is left, in order; decisions the owner already gave>
- **Commands it could not run:** <exact commands, e.g. `cd server; npm test -- tests/billing` — also listed in docs/owner-actions.md when only the owner may run them>
```
