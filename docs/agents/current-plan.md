# Current plan: continue from here

## Accounting design update — 2026-12-15

Owner requested a detailed design, with Egypt first and automatic payroll/provider percentages. Delivered documentation in `e5fbf7cb` on `codex/accounting-blueprint`: [functional blueprint](../finance/accounting-blueprint.ar.md), [technical proposal](../finance/accounting-technical-design.md), and [worked examples](../finance/accounting-examples.ar.md). Phase 26.1 is documentation complete; 26.2–26.7 remain unimplemented. The runtime product specification, schema and money records were not changed. Checked repository links, Markdown tables/fences, 14 journal entries and the financial/payroll/commission examples. Before implementation, resolve the documented policies and update the authoritative specification; follow the owner's current direct-work instructions without Spec Kit. The design branch is the hand-off point for this work; the historical plan below remains intact.

Publication update, 2026-12-15: after the initial automatic approval rejection, the owner explicitly requested uploading `codex/accounting-blueprint` and preparing the complete discussion for the project manager. The owner then clarified that they will send the files to the project WhatsApp group themselves. [Current discussion archive](../feedback/2026-12-15-accounting-design-discussion.md) and [project-manager handoff](../finance/PROJECT-MANAGER-HANDOFF.ar.md) were committed in `1d3dd0ac` and pushed to `origin/codex/accounting-blueprint`; `git ls-remote` verified that the remote matched the full local commit. The agent prepares the delivery files only and sends no WhatsApp message. The historical upload rejection was resolved by the owner's explicit authorization.

Updated 2026-11-09 by the planner. This is the one plan to continue from. Read it first, then `git fetch` and take the
first step that is not ticked. Tick a step with its merge commit when it is done.

## How work runs (owner, 2026-11-09)

- **One working copy: the main project folder** `D:\Programing\Projects\clinic_system`. No new worktrees.
- An item is a branch checked out in the main folder: work, test, merge into `master` with `git merge --no-ff`, push,
  then check `master` out again. Only one session edits the main folder at a time. Before stopping, commit and push, so
  anyone can carry on from the branch named below.
- **Only the session holding the main folder runs `git checkout`, `switch`, `reset`, `stash` or `symbolic-ref` there.** Everyone
  else reviews with `git show` / `git diff <ref>` / `git log <ref>`, which change nothing. Hand the folder over by message.
- The worktrees left from before (`clinic_system_wt_batch`, `_wt_exp062`, `_wt_rxe2e`, `_wt_walk`) are removed as soon
  as their branch is merged. Delete their junctions first, then `git worktree remove`; never delete a junction's target.
- **No test window (owner, 2026-11-23):** tests, builds, Playwright and dev servers may run at any hour.
- **The PC must stay awake while tests run.** Nothing ran on Friday or Sunday night because it was in sleep or standby.
- **Tests:** one test process at a time; at least 2 GB free per file and 3 GB for e2e. Use the disposable database
  (`clinic_w0_pg`, port 5434), never the owner's 5433. A file reporting `Tests: 0 total` or no summary has failed.
- **Sessions are named by lane, not by tab name** (a resumed session gets a new name, and can even take another session's): the
  billing/clinical/export lane is session `8b00b543` ("69" below), the security/UI/tests lane is `d89bd842` ("6b"). Use ListAgents, or
  the pipe address in a message's `from`, when names clash.
- Money and patient documents are checked by the planner before they merge. Everything else merges when its gate is green.

## Next steps, in order

State on 2026-11-09: `master` is `cd35b82a`, and nothing below is merged yet.

1. [x] **Refresh the main folder's packages** (6b; done 2026-11-09 by the billing/clinical session): `npm ci` at the root, then `cd server; npm ci; npx prisma generate`.
2. [x] **`chore/small-batch` `7c1b9667`** (merged `072b8e5a`, 2026-11-09) (6b, worktree `_wt_batch`): rerun the deleted-clinic guard test,
   `tests/platform/lifecycle.test.ts`, `tests/platform/matrix.test.ts` and the client files `PatientImport`, `xlsxReal`
   and `xlsxBuilder`; merge; remove `_wt_batch`. The planner then removes the `useScrollSpy` line from `CLAUDE.md` (only the planner
   or the owner edits `CLAUDE.md`).
3. [x] **`062-export-quality` `7485895e`** (merged 2026-11-09) (69): `npm run build:check`, the full client suite, the server files it
   touches (`billing/balance-after`, `payment-ticket`, `refunds-credits`, `invoice-read-scope`, `doctor-invoices`,
   `architecture`); merge.
4. [x] **`chore/initial-chunk-check` `26fbab76`** (merged 2026-11-09, with two fixes found against the real build) (69): the first-download guard checked against the real build; merge.
5. [x] **`fix/prescription-print` `3db82365`** (merged 2026-11-09; the one-page fit did not hold, recorded in A11) (69, worktree `_wt_exp062`): render the prescription in Arabic and
   English. If the dose line is still out of order without step 6, merge 5 and 6 together. Replace the "to be checked"
   line in spec Amendment A11 with the result, then merge.
6. [x] **`fix/rtl-paragraphs` `8364fd6e`** (merged 2026-11-09 as `merge3-rtl-paragraphs`, with the planner's three review fixes) (69): render every Arabic export before and after; the planner reviews the
   pages that change; merge; remove `_wt_exp062`.
7. [x] **`chore/prescriptions-e2e`** (6b): run on the built stack with 3 GB free. It also proves the lazy pages after step 3. Done 2026-11-09: 14/14 on the built stack (lazy pages after the chunk group load), merged `b2ca744c`.
8. [x] **OPS-09 real load run** (measured 2026-11-09, `ef054c47`: one user inside every D14 budget; 50 users over budget on the shared development PC, so go-live row D8 re-runs it on the production server) (6b): after 22:00 with 3 GB free; report p50 and p95 against the D14 budgets.
9. [x] **062 export quality, tranches 4 to 7** (all merged 2026-11-09: `8740a6bf`, `3c913a1b`, `485c55e3`, `fe97db32`, `210a88aa`) (69): pushed, untested: `062-clinical-docs` (tranche 4 + 3b, FR-072) and
   `062-data-exports` (tranche 5). Still to write: FR-045, FR-030 (treatment-plan PDF, its own merge, planner review), tranches 6 and 7.
   One merge per tranche after its harness run.
10. [~] **Phase 6 retest** - the AUTOMATED part is DONE 2026-11-10 (6b: static checks, client, admin, kit, landing, 344 server steps, full e2e 22/22, backup rehearsal, OPS-09; see the 16-status row); what is left is the owner's browser walk 12 to 15 November (owner 2026-11-09: the automated part starts now, on the full PC; 6b runs client, e2e, rehearsal and
    the server folders outside money/clinical, the billing lane runs the money/clinical server folders; the owner's walk stays 12 to 15 November): the full suite, a browser walk including the
    return screens, printing under the production CSP, and `bash deploy/backup/rehearse-local.sh`. Remove `_wt_walk`
    after the walk.

Details: `docs/audits/2026-10-25-production-readiness/17-finish-plan-2026-10-31.md` (the finish plan),
`16-status-2026-10-31.md` (what merged), `docs/agents/claude-queue.md` (owner requests), `docs/todo-later.md` (218 open).

## Waiting on the owner

- Keep the PC awake on test nights.
- Ask the clinic tester which role Dr. Ali's account had when *Add item* showed on an invoice.
- Turn on *No service before the consultation is recorded* (`services_need_record`) for the tester's clinic.
- Confirm the wording of the visit documents (medical report, review notice, doctor's report).
- Decisions: SMS and e-mail providers (C6-16), the patient's phone view of the receipt QR, custom-domain rules, a
  "system" actor in the audit log.
- Hosting, payment provider and prices; the lawyer (sick leave, overdue data requests), ZATCA, the accountant, Meta and a
  clinician; backups, drills and the pilot sign-offs.
