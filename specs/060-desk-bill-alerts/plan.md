# Plan — 060 Desk bill alerts

**Branch**: `060-desk-bill-alerts` · **Spec**: `spec.md` · Lane 3 (merge only on the owner's "merge") · MVP v1.60.

## Summary

Three events (`bill_sent`, `visit_closed_due`, `arrived_owing`) are emitted by billing and appointment code after their
transactions commit through one new seam, `shared/billing-events.ts` (the same shape as `appointment-events.ts`). A listener in
the notification module stores one `payment` notification per desk member (holders of Payments Create who work in the branch —
the composition `permissionService.holdersOf` ∩ `branchService.branchMemberIds` already used by the daily failed summary),
deduplicated by the existing per-user `notifications.event_key` unique index. `GET /billing/to-collect` lists what the desk
should collect from any day. The client polls it every 30 s and drives the home card, the badge, the pop-up with the chime and
the `bill_alert_sound` preference. No migration (FR-007: `event_key` already exists, so no `dedup_key` column).

## Constitution check

Layering: the seam keeps invoice / appointment code free of a notification import; the new route is a billing repository read.
Permissions: Invoices Read + Payments Create (both existing pairs). i18n: en + ar twins on the server (`notification.*`) and the
client. Tokens-only styling; kit Toast / Badge. Audit: notification creation is not audited (as today); no write route.

## Changes

- Server: `shared/billing-events.ts`; `notification.listeners.ts` + `notification.constants.ts` + `NotificationParams`
  (`amount`, `currency`, `invoice_number`) + locale keys; emitters in `invoice.service.sendVisitBill` (created / rebuilt),
  `invoice.hooks onEncounterCompleted` (invoice with a patient balance or a draft to issue) and `appointment.service transition`
  (arrival to checked_in / awaiting_payment) with the patient's other-invoice balance read through a billing seam;
  `billing.service.toCollect` + repository + route + validator; `PREFERENCE_RULES.bill_alert_sound`.
- Client: `api/billing.toCollect`, `components/billing/useBillAlerts` (poll, pop-up, chime via `callSound.playChime`, badge count
  context), `components/dashboard/BillsToCollect` in `ClinicDashboard`, Sidebar badge, UserMenu toggle, Invoices
  `?view=to-collect`, preference store key, locales, help topic `bills_to_collect`.
- Docs: MVP §12 / §13 / §6 rule 9 (v1.60), phases, README, status report.

## Tests

Server: `tests/billing/to-collect.test.ts` (list, branch, any date, insurer-only excluded, permission matrix),
`tests/communication/bill-alerts.test.ts` (three events, recipients by branch + permission, no doctor, dedup on rebuild / retry),
preference validation. Client: `BillsToCollect`, `useBillAlerts` (first load silent, new id → toast + chime, sound off → no chime),
Sidebar badge, UserMenu toggle. `rbac/matrix.test.ts` and `auth-matrix` entries for the new route.
