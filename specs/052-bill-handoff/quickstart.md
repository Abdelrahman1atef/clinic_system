# Quickstart: Bill hand-off (052)

**Branch**: `052-bill-handoff` (stacked on 051 → 050 → 049 → 048 → 047 → 046, with master's 045 merged in) — written by the
agent on 2026-10-28, **uncommitted**. MVP v1.50. Lane 3: merge only on the owner's "merge".

## Gate log (AGENTS.md §3) — not run

The writing agent had no test runner (the machine had < 0.5 GB free RAM and another worktree's full gate was running), so
nothing below has been run yet. Record the numbers here and in the `GATE052` row of `docs/status-report.md`.

| Step | Command (from `server/` or `client/`) | Result |
|---|---|---|
| Prisma client | `npx prisma generate` (schema changed: enum `InvoiceBillAs`, `Invoice.bill_as`, `@@index([encounter_id])`, `Organization.free_follow_ups`) | not run |
| Migration safety | `node scripts/check-migration-safety.mjs` (no flagged statement; a `-- rollback-safe:` note documents the index swap) | not run |
| Dev database | `npm run prisma:deploy` | not run |
| Server types / lint | `npm run typecheck`, `npm run lint` | not run |
| Red first (on 051) | `tests/billing/{send-bill,bill-as,supplementary-invoice,free-follow-ups,visit-billing}.test.ts`, `tests/encounters/cancel-billed-visit.test.ts`, `tests/migrations/bill-handoff-grants.test.ts`, the 052 cases of `tests/workspace/visit-category.test.ts` | not run |
| Server folders | billing, encounters, workspace, rbac, audit, migrations, architecture, appointments, reports, onboarding, platform, cli, organizations, cycle (heavy folders one file per process) | not run |
| Client | `npm run typecheck`, `npm run lint`, `npx vitest run --maxWorkers=1 --shard=k/4` ×4, `npm run build:check` | not run |

## Rollback

`prisma/rollback/20261029130000_bill_handoff.sql` (psql as the database owner, one transaction) removes the `invoices:send`
grants and permission, puts `invoices_encounter_live_key` back, drops `invoices.bill_as` / `InvoiceBillAs` and
`organizations.free_follow_ups` (record a clinic's chosen allowance first). It can run **only before the first supplementary
invoice** — the old index allows one live invoice per visit, so the step fails while a visit holds two (cancel the
supplementary draft first, or keep the release). The previous release ignores both new columns and the new permission.

## Click counts (docs/rules.md §6a)

- Doctor hands the bill to the desk: **1 click** (*Send cash bill* / *Send insurance bill* / *Send bill* under *Services*);
  the visit stays open (SC-001).
- Desk collects a sent bill: **2 clicks** to the payment dialog (*Take payment* on the card or waiting-table row, then the
  dialog's issue-and-pay), as for a closed visit's draft.
- Work added after payment: **1 click** (*Send again*) — a supplementary draft for the added services only.
- Desk switches cash ↔ insurance on a draft: **1 click** (*Bill as* on the invoice page).
- Who collected a service: **0 clicks** for the first name and the state; **1 click** for every payment ("Mona +1").
- Owner sets the free follow-ups: *Administration → Organisation*, one number, **Save** (the *Finish setup* card links there).

## Walks

The owner's walks with the dentist are listed in `docs/todo-later.md` *052* (English and Arabic, as `clinic_app`).
