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
| 3 | Audit fixes, Waves 2 and 3 (finish plan phases 1–6) | **Phases 1–5 merged** | Packages A–F, DOC-02, the small build batch (merged 2026-11-09) | OPS-09 measured 2026-11-09 (single user inside every budget; 50 users over budget on one shared machine - needs a real server, go-live checklist); Phase 6 automated retest done 2026-11-10 (all green after the fixes in the 16-status row); the owner's browser walk 12–15 November |
| 5 | Audit leftovers found by the 2026-11-10 coverage check | **Billing/clinical lane items merged (C6-11, C5-17); security-lane items open** | Coverage check: 79 P0-P2 = 63 fixed, 12 owner, 4 partial; 92 P3 = 74 fixed, 9 partial, 5 open | 4 P2 and 14 P3 engineering items below, split between the lanes; tests from 18:00 |

## Open tasks (details)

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

### [ ] YYYY-MM-DD — <task in one line>
- **Asked by the owner (verbatim):** "<the request as written>"
- **Lane / why blocked:** <lane; the rule or limit that stopped it, e.g. "Lane 3 H4 billing math" or "sandbox: no Docker">
- **What was done:** <files read or changed; tests written; findings>
- **Where it stopped:** <branch `codex/<slug>` or "nothing committed"; last commit; failing command and its first error line>
- **Next steps for Claude:** <what is left, in order; decisions the owner already gave>
- **Commands it could not run:** <exact commands, e.g. `cd server; npm test -- tests/billing` — also listed in docs/owner-actions.md when only the owner may run them>
```

### [ ] 2026-11-10 — Audit leftovers (coverage check of the 2026-10-25 audit)
- **Asked by the owner (verbatim):** "now i want to check if all notes from last audmit is covared", after "ok finish all" (2026-11-09).
- **Lane / why:** Lanes 1-2 unless marked; the planner checked the four P2 items and four P3 items in the code (2026-11-10).
- **What was done:** two read-only checks of every finding against master `0b88ac17`: P0-P2 63 fixed, 12 owner, 4 partial, 0 open;
  P3 74 fixed, 9 partial, 5 open, 1 owner, 1 parked, 2 N/A. The status file's 2026-10-31 sections are stale; its first table overrides them.
- **Security/ops/docs lane (6b):**
  - SEC-08 (P2): the `api` service gets its own environment without `DATABASE_MIGRATION_URL`, `DB_APP_PASSWORD`, `DB_BYPASS_PASSWORD` (only `migrate` needs them); `compose.yaml`, `deployment.md:133`.
  - AUDT-01 (P2): audit durability - an alert on "Audit entry lost" (Grafana rule), failed queue jobs reconciled instead of dropped after 3 attempts, and a runbook note.
  - OPS-03 (P1) and MSG-09 (P2), docs: `deployment.md` §5 requires bucket versioning; go-live rows for the S3 document bucket versioning, approved WhatsApp template names, SMS sender IDs (incl. promotional) and SPF/DKIM/DMARC.
  - C2-06: platform `login` counts the attempt before bcrypt; platform `changePassword` counts failures.
  - C2-09: refresh, logout and switch require the request's own origin; a host check on `logout {all}`; no CORS credentials for custom-domain origins.
  - C1-17: bind the tenant-export download token to the session that minted it.
  - C2-11 (planner decision 2026-11-10, amend spec §6 r22): the second factor is required by privileged grants (`users:write`, `roles:write` and the owner-only pairs), not by role slug.
  - C2-16 (planner decision): the code follows spec r31, so only the platform owner resets a shared factor (drop `staff:factor_reset` from platform_support); fix the `auth.routes.ts:53` comment.
  - T2-7 (planner decision): keep reading an unsigned callback only to describe the refusal, size-limited; record it in the spec B5 note.
  - C7-23 resource limits, `read_only` and `cap_drop` on web and backup, api restarted when unhealthy; C7-24 mount only the master-key file into api; C7-26 a boot warning and an alert when production has no `SMTP_HOST`; C7-29 landing tests in `ci.yml`; C7-31 `backup-restore.md` says Redis is not backed up; C7-28 the five wrong doc lines; `status-report.md` 055/060 "NOT merged" lines and `specs/055-dev-clock/tasks.md` ticks; small: C1-11 export builder org check, C2-07 forgot-password timing.
- **Billing/clinical lane (69):**
  - C6-11 **merged 2026-11-10** (acbd0fc5): `marketing_sender` on the clinic's own SMS setting, passed in `channel.driver.ts` (the owner registers the ID).
  - C5-17 follow-up **merged 2026-11-10** (f7cf497c): reverse and re-record is the documented remedy (billing runbook, Help topic `insurer_payments`, regression test).
- **Waiting on the owner:** C4-15 (do photos uploaded through *Documents* need the dermatology photo consent? Recommended: no, consent stays on lesion photos); C6-16 SMS and e-mail providers; BKP-03 / L-7 landing wording after the S-4 document-encryption decision; the owner items of BKP-02, LEG-01, REL-01, OPS-01/02/04, CLN-07, FIN-15, MSG-05 and OPS-09 (go-live checklist).
- **Commands it could not run:** none; tests run in the owner's window (from 18:00).
