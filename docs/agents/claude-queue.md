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

## Status at a glance (updated 2026-11-09)

Nothing merges before its tests pass. Tests run only in the owner's test window (Sunday to Thursday 18:00 to 08:45, and
Thursday 18:00 through to Sunday 08:45).

| # | Task | Status | Done so far | Left |
|---|---|---|---|---|
| 1 | Clinic tester's notes, 2026-11-05 | **Built and merged**, one question open | All 3 bugs; paid services locked; no service before the consultation is recorded (setting); patient statement; payment receipt ticket; cash count; visit documents; summary beside visits; clearer alerts | The tester's answer on the *Add item* role (no change until then); the owner turns on `services_need_record` for the tester's clinic; sick leave not built (owner decision); screens walked in the Phase 6 retest |
| 2 | 062 export quality (every PDF, Excel and CSV) | **In progress** | Tranche 1, the PDF font fix and tranches 2-3 (footer, long dates, digits, receipt balance; harness layer A) the Arabic paragraph direction for every export, and tranche 4 (clinical documents: letterhead, dates, per-tooth and readings tables, the QR export split into numbered codes) with 3b (the space before "في"), and tranche 5 (one Excel builder, Excel next to the CSVs, CSV numbers and union of columns, the perio part of the clinical export, console CSV headings) merged 2026-11-09 | Waiting for tests: tranches 2–3, the first-download guard (merged 2026-11-09), prescription print fix (merged 2026-11-09) and the one-page A5 fit with its stress fixtures (merged 2026-11-09), Arabic layout, tranche 4 (clinical documents + the dropped space), tranche 5 (data exports + console CSV headers), the treatment-plan PDF (planner checks its figures). Not written yet: the clinic audit-log export (FR-031), tranche 7 |
| 3 | Audit fixes, Waves 2 and 3 (finish plan phases 1–6) | **Phases 1–5 merged** | Packages A–F, DOC-02, the small build batch (merged 2026-11-09) | Load run OPS-09; Phase 6 retest 12–15 November |
| 4 | Full check of master after the 054–061 merges | **Partly done** | Server and client check on 2026-11-05 (1,690 of 1,691; the one failure fixed in `ac73f3f1`) | The e2e part runs in the Phase 6 retest; then this task closes with it |
| 5 | Bilingual dental service and category catalogue (Ali) | **Not started** | Approved by the owner 2026-11-05; Ali's queue note merged | Ali's report and screenshots committed to the repo; then a Spec Kit feature after 062 (next free number) |

## Open tasks (details)

### [ ] 2026-10-31 — Full check of master after the 054–061 merges
- **Asked by the owner (verbatim):** "i ok with all" (the planner's list of 2026-10-31: 058, the early check-in test, a full check
  of master, then the audit's Wave 2 remainder).
- **Lane / why blocked:** Lane 1 (tests only); not blocked — waits for the 054, 056, 057 and 061 merges.
- **What was done:** nothing yet.
- **Where it stopped:** nothing committed.
- **Next steps for Claude:** assigned to `clinic-system-6f` after the early check-in test. On the merged master: every server
  folder (one jest process per folder, big folders per file, `--maxWorkers=1`), all client shards, lint, typecheck,
  `build:check`, and the e2e critical path (`e2e/critical-path.spec.ts` + `reception.spec.ts`). A failure in the code under test is
  fixed in Lane 1/2, or reported to `clinic-system-64` when it touches billing rules (Lane 3). Report the totals per folder.
- **Commands it could not run:** none yet.

### [ ] 2026-10-31 — Audit fixes, Waves 2 and 3, high priority (packages A–F of `docs/audits/2026-10-25-production-readiness/16-status-2026-10-31.md`)
- **Asked by the owner (verbatim):** "i ok with all", then "this notic must be fix and finishe the is high periotity" (2026-10-31).
- **Lane / why blocked:** package A (money) is Lane 3 H4 — 64 merges each part after its green gate and check (owner rule 2026-10-31: merge as soon as the feature is done and its gate is green, after the planner checks the report). Packages B–F are Lane 2
  unless a part needs a spec amendment (H1), which is flagged. Items that depend on an owner decision (listed at the end of
  `16-status-2026-10-31.md`) wait for the owner's answer; everything else can start.
- **What was done:** the status of all 171 findings was re-checked in the code. `16-status-2026-10-31.md` lists what is fixed,
  partial, owner-only and open, plus ten bugs found outside the register.
- **Where it stopped:** nothing committed.
- **Next steps for Claude:**
  - **Approved plan (owner, 2026-10-31):** `docs/audits/2026-10-25-production-readiness/17-finish-plan-2026-10-31.md`.
    Decisions D1–D24 there replace the open questions.
  - **Phases:**
    - Phase 1: 98 does A (money, before 058), 6f does B (security) after the F0 bundle headroom.
    - Phase 2: 98 does 058, 6f does D (ops).
    - Phase 3: 98 does C (clinical), 6f does E (messaging).
    - Phase 4: 98 builds the clinic ZATCA e-invoicing feature (Spec Kit, Lane 3), 6f does F (tests, e2e).
    - Phase 5: the larger items and DOC-02.
    - Phase 6: the retest gate and the six-pass re-check.
  - **Way of working:** one small branch per package part (`bugfix/audit-<pkg>-<slug>`). Each fix gets a regression test that
    fails before the fix, and names its finding IDs in the commit. Tick the IDs in `16-status-2026-10-31.md` when merged.
- **Commands it could not run:** none yet.

### [ ] 2026-10-31 — Implement feature 062 export quality (after the finish plan, phase 7)
- **Asked by the owner (verbatim):** "i want stande alone spec for any feature of export the file to pdf or excle any source out but is
  file i check it some time but i found some bugs and missing data make this spec for todo of u to make after this all, also from the
  thinge u need for check the rtl and ltr".
- **Lane / why blocked:** Lane 2 (display and export only; no billing rule changes). Not blocked. It starts after phases 0–6 of
  `docs/audits/2026-10-25-production-readiness/17-finish-plan-2026-10-31.md`. Merge when done and green (owner rule 2026-10-31).
- **What was done:** spec on branch `062-export-quality` (3b19ee38). It covers 34 inventoried exports plus three missing ones
  (treatment-plan PDF, clinic audit-log export, per-patient record) and a Playwright Arabic/English export harness.
- **Where it stopped:** spec only.
- **Next steps for Claude:** `/speckit-plan` → `/speckit-tasks` → `/speckit-analyze` → implement US1–US6. Verify the overlaps
  built earlier rather than rebuilding them (FIN-05, CLN-06, C3-11, F-004, CLN-11, C4-20, the clinic ZATCA QR). Whichever
  implementer is free first takes it.
- **Commands it could not run:** none yet.

### [ ] 2026-11-05 — Prepare the bilingual dental service and category catalogue

- **Asked by the owner (verbatim):**

  > بنائا علي هذا التقرير هل تستطيع تعديل و اضافة هذه التصنيفات والخدمات في قوائمة المشروع مع الالتزام بعدم التكرار وربط التصنيفات بخدمات طب الاسنان حتي يكون جاهز للطبيب بدون اضافتها بواسطة كل عميل يدوي ؟

- **Source material:** the 13-category table in the owner’s message, the pasted 85-row `DENT-1`–`DENT-85` report with approximate SAR ranges, and screenshots `Screenshot 2026-11-05 141542.png` and `Screenshot 2026-11-05 145920.png`. The report has additional pediatric and cosmetic entries and a few different category assignments. The screenshots show an existing `Preventive` category and uncategorized services. Use the original attachments in the owner’s chat to reconcile the catalogues.
- **Owner approval (2026-11-05):** “i take confirm from the project manger make it this time and he will review it after finish make pull request to master for reivew and merge”. Pricing decision (verbatim) “أسعار افتراضية من التقرير قابلة للتعديل”. Work on `ali/dental-service-catalogue` and open a PR to `master` after the implementation and gate, for the project manager to review and merge.
- **Lane / why blocked:** Lane 3 H1 for automatic dental-specific catalogue setup and H5 for assigning categories to existing service rows, approved above. AGENTS.md §2 requires overlapping branches to finish first. `git fetch origin`, `git branch -r --no-merged origin/master`, path-limited `git diff --stat`, and `git cherry` confirmed independent, unmerged changes in `docs/mvp-specification-v1.md` on `bugfix/063-hardening`, `bugfix/audit-c4-18-recorded-by`, `bugfix/audit-c4-20-pseudonymised`, `bugfix/audit-cln11-patient-record`, `bugfix/audit-fin07-vat-defaults`, `bugfix/audit-fin11-recovery-period`, and `bugfix/audit-fin15-issued-never-void`. The spec amendment must precede application changes. The 063 hardening and C4-18 branches also touch `server/prisma/schema.prisma`. `bugfix/audit-g12-dates` touches the branch service and repository, and `bugfix/audit-fin07-vat-defaults` touches tenant provisioning.
- **What was done:** reviewed MVP §§12 and 27.1 DM3, the screenshots and report, `server/src/modules/service/service.seed.ts`, `service.service.ts`, and `server/src/shared/specialty-seeders.ts`. The existing branch seed has 23 entries and inserts only by exact English name. Service categories are organization-wide, services are branch-specific, and service codes are unique per organization. Alias matching is needed for items such as `Periapical X-ray` / `Periapical Radiograph`, `Fissure sealant` / `Pit and Fissure Sealant`, and `Tooth extraction (simple)` / `Simple Extraction`.
- **Where it stopped:** `ali/dental-service-catalogue` at `deca38b9` before this queue update, based on `origin/master` at `f591c523`. Spec Kit and the relevant code paths were reviewed. The conflict check succeeded and identified the overlapping open work above. Application code, schema and data untouched. The first `git fetch origin` in the earlier review failed with `error: cannot open '.git/FETCH_HEAD': Permission denied`; later authorized fetches succeeded.
- **Next steps for Claude:** once the overlapping work is resolved, update the review branch from `origin/master`, amend MVP §12, and use the next free feature number (064 is reserved on a remote branch). Specify installation for new and existing dental clinics using the specialty seeder path in §27 and handle new branches. Reconcile the two inputs before coding. Reuse existing categories and services when the match is unambiguous, add missing entries once per relevant organization or branch, and fill only empty category links for matching existing services. Preserve existing service IDs, prices, statuses, and clinic-selected category links. Use editable defaults derived from the report where it supplies a SAR price. Document the chosen range-to-price rule and treatment of unpriced services and non-SAR clinics. Keep ambiguous matches for review. Resolve `DENT-*` code usage against organization-wide uniqueness, and consider stable internal keys so a rename does not recreate a starter row. Test old and new clinics, multiple branches, repeated and concurrent runs, bilingual matching, and non-dental isolation. Complete the Spec Kit flow and local gate, then open the requested PR.
- **Commands it could not run:** application work did not start, so server `npm run typecheck`, `npm run lint`, and `node --max-old-space-size=3072 node_modules/jest/bin/jest.js --maxWorkers=1 --forceExit` for affected suites are pending. Browser checks and the implementation PR are pending. The owner’s Cairo test window applies to all heavy verification.

### [ ] 2026-11-05 — Clinic tester's notes from WhatsApp (FDH General, 17 messages, 12:17–15:51)
- **Asked by the owner (verbatim):** "i want to collect all note from broser to fix from community FDH General the notes of today", then, after seeing the list with a recommendation on each, "scaudale this to fix". Taken as the owner's go on the recommendations below; the spec amendments still come to the planner before code.
- **Lane / why blocked:** bugs Lane 1–2. Items 1–5 Lane 3 (H1; item 1 also H4). Build in the order below. Names and the tester's photos stay out of the repo.
- **What was done:** read every message and photo, and traced the causes in code. None of the bugs is reproduced yet, so each fix starts from a failing test.
- **Where it stopped:** nothing committed for these notes except this entry. The three bugs are with the security/ops/UI lane.
- **Bugs (security/ops/UI lane, done: 5880bb51, c4252c4d, f438ea17):**
  - Tag filter misses on case (`Vip` vs `VIP`): `patient.repository.ts` `hasSome` is exact.
  - "Unsaved notes" prompt after a save: `Encounter.tsx` `notesDirty`; the server trims and the client never resets `notes`.
  - The current visit's row in *Visits* stays stale: `PatientVisitHistory.tsx` fetches on `patientId` only.
- **Next steps for Claude, billing/money/clinical lane, after its eight branches merge:**
  1. **[Done in 07a0e9d0] Paid services locked (first, before the Phase 6 retest).** Today cancelling a billed service only warns (`billing.credit_note_suggested`, `invoice.hooks.ts`) and nothing stops an edit. Recommended: from the moment the invoice is issued, refuse changes to its service, teeth, quantity and price, and refuse a cancel, until a credit note covers the line. Reception or the doctor requests the return; a holder of the permission approves it, in full or in part, so income and cash custody stay right. Unpaid or cancelled services can be removed from the visit, as a soft delete with the audit kept. Reuse credit notes; the requested step is the only new state. Amends §12 and §21 Billing.
  2. **[Done in b19380bf] 064 compact diagnosis, with the required-entries rule (a separate setting, `services_need_record`, since `services_need_diagnosis` is on in every clinic).** No service until complaint, signs and symptoms, and diagnosis are entered. Extend the `services_need_diagnosis` setting, per clinic, off by default.
  3. **[Done in e649c91f] Patient account statement.** Extend `StatementReport`: numbered tables per provider, by date and time, linked to the visit, with a button on the visit too.
  4. **[Done in c5fd36f6] Small printed ticket after the fee.** Logo, licences, VAT number, ticket and room numbers, doctor, patient, date and time of collection, invoice number, payment details by type (cash, insurance, discount, company discount), QR. The clinic's choice of fields is a second step.
  4a. **[Done in 05849340] Cash count (owner's go 2026-11-05, "yes schedule the cash count after the ticket"; the requirement is the 2026-10-24 clarification in the Done entry on the waiting-room table).** Each payment already names who collected it, and My collections and the slip exist. Not built: comparing counted cash with expected cash. Lane 3 H1 and H4, so the spec amendment comes to the planner before code. It must settle: the period or shift being counted, the opening balance, cash received and cash refunded (card and transfer are never custody), handovers, who records the count and who reviews it, and how a shortage or surplus is recorded and closed. Attribution is the collecting user, kept apart from whoever checked the patient in.
  - **Owner decisions 2026-11-06 (verbatim: "all recommended"), cash count:** the Owner and the Accountant count; the Owner may close any difference and an Admin others, never one they counted or one against themselves; closing records a decision and a required note, with no money moved and no balance owed by staff; each count covers the period since that person's last count, the first being a baseline. Sick leave: not offered for Saudi clinics, pointing to the official Sehhaty service; elsewhere only if a lawyer agrees, so it is not built until then.
  5. **[Done in 3e4e69af, without the sick leave] Visit documents.** Sick leave, review notice, medical report, and a detailed doctor's report with procedures and attachments. Extend `VisitReport`. Counsel reviews the sick-leave wording before go-live.
  6. Then the dental catalogue (waits for its report and screenshots in the repo), then 062 export quality so it covers these new documents.
- **Security/ops/UI lane, done:** summary and notes beside each visit 6daaada3, clearer alerts 9d08bf17.
- **Waiting on the tester:** "Add item" on an invoice seen under a doctor's name. A default Doctor has no `invoices:create`, so the owner asks which role that account has. No change until then.
- **Commands it could not run:** none; this entry is docs only. All verification follows the owner's test window.

## Entry template

```markdown
### [ ] YYYY-MM-DD — <task in one line>
- **Asked by the owner (verbatim):** "<the request as written>"
- **Lane / why blocked:** <lane; the rule or limit that stopped it, e.g. "Lane 3 H4 billing math" or "sandbox: no Docker">
- **What was done:** <files read or changed; tests written; findings>
- **Where it stopped:** <branch `codex/<slug>` or "nothing committed"; last commit; failing command and its first error line>
- **Next steps for Claude:** <what is left, in order; decisions the owner already gave>
- **Commands it could not run:** <exact commands, e.g. `cd server; npm test -- tests/billing` — also listed in docs/owner-actions.md when only the owner may run them>
```
