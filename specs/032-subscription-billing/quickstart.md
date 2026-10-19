# Quickstart: Subscription Billing (032)

## Run

```powershell
docker compose up -d
cd server; npm run prisma:deploy; npm run db:roles; npm run dev     # PAYMENT_GATEWAY=sandbox, EINVOICE_PROVIDER=sandbox
cd client; npm run dev                                              # Owner: account menu → Subscription
cd admin;  npm run dev                                              # Console: Commerce → Subscriptions, Invoices, Revenue
npx tsx scripts/billing-tick.ts --at 2026-11-20T08:00:00Z          # one billing run at a chosen moment
```

## Scenarios

1. **Convert a trial (US1)** — Owner of a trialing clinic → *Subscription* → plan *Clinic*, monthly → *Continue* →
   sandbox page → *Visa •••• 4242* → back: active, next renewal in a month, card shown, invoice paid with QR.
2. **Decline (US1)** — same with *Mastercard •••• 0002*: still trialing, *Try again*.
3. **Renewal and dunning (US2)** — run the billing tick at the period end with a succeeding card (new invoice, new
   period); switch the token to the failing card and run again (past due, bell + e-mail), then on days 1, 3, 7
   (retries), then day 14 (suspended); pay from *Subscription* (active).
4. **Hard decline (US2)** — expired card: no retries, *Replace card* asked.
5. **Upgrade / downgrade / cancel (US4)** — upgrade mid-period (prorated charge), schedule a downgrade, cancel and
   resume, cancel and run the tick past the period end (cancelled, Owner read-only).
6. **Bank transfer (US5)** — console → clinic → *Subscription* tab → bank transfer yearly → invoice with due date →
   *Mark paid* with a reference → clinic active. Refund a card payment (step-up) → credit note.
7. **E-invoices (US6)** — a clinic with a VAT number gets a *standard* cleared invoice; without, a *simplified*
   reported one; counters increase by one and each PIH is the previous hash; switch the sandbox provider to fail →
   pending, then *Retry e-invoice*.
8. **Revenue (US7)** — after scenarios 1–6, *Revenue* shows MRR, net new MRR parts, ARPA, trial conversion; export CSV.

## Automated checks (local CI gate)

Server per folder (one runner only), lint, typecheck, migration safety + drift; client, console and kit suites, lint,
builds; the card-data scan (SC-006); callback replay ×10 (SC-002).

## Recorded results

| Check | Result |
|---|---|
| Automated suites (2026-10-20) | Server: one runner per test folder, platform per file, `--forceExit` (the RBAC suite passed but its Jest process did not exit) — 410 suites, 7,232 tests passed, 10 skipped (the platform matrix needed the billing router in its list; rerun 448/448). Clinic app 265 files; console 28 files / 231 tests; kit 29 files; site 6 files. Lint and typecheck clean (server, clinic app, console). Builds: clinic app 254.9 KB of the 267 KB budget, console built. Migration safety (the `einvoice_chains` rename marked rollback-safe — the table was created earlier in this unreleased feature) and schema drift clean. |
| Walk (2026-10-20) | Headless Chromium, own walk database (`clinic_system_walk_test`, Redis DB 3), built clinic app and console behind an `/api` proxy, sandbox gateway and e-invoicing — 9/9: trial Owner opens *Subscription* from the account menu; Mastercard •••• 0002 declined, trial kept; Visa •••• 4242 → active, card shown, paid `PINV-` invoice; invoice PDF downloads; card replaced with Visa •••• 4000 → the billing run at the period end fails → *Pay now* → Visa •••• 4242 → active again; Arabic page right-to-left; console finance signs in (password + authenticator code), sees the subscription, resends an invoice with a reason, Revenue shows the month. No console errors. |
