# Implementation plan · 078

Build in the existing clinic Express/Prisma API and React/Vite client. Follow MVP §§5, 12, 15, 17, 19, 20 and the §23 accounting amendment. Use the existing billing amounts, organization currency helpers, custody lock, approval actors, branch resolver, export pipeline and UI kit. Keep platform subscription accounting isolated.

1. Establish tenant-scoped accounts, periods, opening detail, permissions, immutable journals and event capture. Coordinate activation and first posting with the organization currency-change lock. Start the ledger at cutover with zero balances or newly documented opening balances. Preserve existing clinic records in their current workflows and build source links for new accounting activity from cutover onward.
2. Connect the source writes inside their existing transactions. In particular, capture performed procedures, consultations and confirmed package delivery at the source. Keep post-commit billing hooks for their existing purpose. Forward corrections as versioned deltas. Reuse existing issued invoice/credit tax snapshots and settlement child movements.
3. Build supplier, stock, contract, asset and payroll workflows. Add cash and bank reconciliation after source identifiers and controls are available.
4. Close periods and publish immutable statements and scoped exports. Deliver setup, financial summary, daily entry, review and drill-down screens alongside each story. Enable by organization after automated rehearsal. Keep optional policy reminders separate from readiness.
5. Use additive recorded migrations, forced tenant RLS and parent guards. During rollout pause new accounting posting via the module switch while retaining captured events, read access, and published reports. Resume by replay and reconcile before close.

## Constitution check

Domain logic in services, Prisma in repositories, typed validated controllers, existing success/error envelopes, stable EN/AR keys and shared UI. Every resource belongs to the clinic module registry. Resolve permissions and branch scope on server, including attachment download. Minimize audit payloads, retain source and actor IDs, and redact payroll and clinical details from logs. Test with disposable PostgreSQL, isolated tenants and existing migration, currency, billing and access matrices. No browser walkthrough.

See [data model](data-model.md), [contracts](contracts/accounting.md), [acceptance](quickstart.md) and [tasks](tasks.md).
