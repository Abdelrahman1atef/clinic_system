# Quickstart — 050 Reception Money (MVP v1.48)

Walk after `npm run prisma:deploy` (migration `20261029110000_reception_money`) on a development clinic with a Receptionist,
an Accountant and a Doctor, in English and Arabic, signed in as each. Signed in as `clinic_app` for the API checks.

## Receptionist
1. The sidebar's *Billing* shows **Invoices** and **My collections** only.
2. Type `/billing/income`, `/billing/receivables`, `/billing/payments`, `/billing/cash-summary`: each lands on the dashboard.
   `GET /api/v1/billing/provider-income`, `/insurance-companies/:id/receivables`, `/insurer-payments` → **403**.
3. *Check in and pay* a booked patient, then *Take payment* on another invoice (cash) and one by card.
4. **My collections**: the three payments, by method, *Cash to hand over* = the cash; the invoice count; no colleague's row.
5. Save a payment with an earlier payment date: it shows today with *Dated …*.
6. **Print hand-over slip**: header, your name and employee number, branch, day, print time, totals, rows, *Handed over by* /
   *Received by* (name, signature, time). In Arabic: right to left, «إيصال تسليم العهدة».
7. The patient's *Billing* tab and the invoice page list every payment (a colleague's too) with receipts; the Today board
   names who took each fee.
8. `GET /api/v1/payments?received_by=<colleague>` → empty list; `GET /api/v1/billing/collections?received_by=<colleague>` → 403.

## Accountant
1. *Billing* keeps Invoices, Payments, Receivables, Cash summary and Provider income.
2. Cash summary → *By receiver* → a receptionist's name opens her collections of that day and branch; print her slip.

## Doctor
1. *Provider income* and *Receivables* show only their own; no provider picker; the insurer-payment list is empty.

## Upgrade
1. On a copy of an existing clinic: the system Receptionist's *Payments — Read* reads *own* in *Roles*; Owner, Admin and
   Accountant hold *Income and receivables — Read*, the Doctor *own*; a custom role that read invoices reads income at the
   same scope. Review custom roles copied from the Receptionist (they keep *all* until edited).
