# Quickstart: Reporting Dashboard (025)

Validation walk for the owner (and the agent's browser walk in Brave through the Chrome extension). English and
Arabic; roles Owner, Doctor, Accountant, Receptionist, Assistant.

## Prerequisites

```powershell
docker compose up -d
cd server; npm run prisma:deploy; npm run seed       # applies <ts>_reporting_indexes; no data step
npm run seed:report-demo                             # development only: a month of appointments, visits, invoices
                                                     # (visit, plan, manual), payments, refunds, credit notes and
                                                     # insurer payments across two doctors (scripts/seed-report-demo.ts)
npm run dev
cd ../client; npm run dev
```

For SC-006 (volume): `cd server; npx tsx scripts/seed-report-demo.ts --volume year` creates a year at 25 000
appointments / 20 000 invoices in a throw-away organisation (never on a shared server); time
`GET /reports/revenue?from=<1 Jan>&to=<31 Dec>&fresh=true` and the same without `fresh` (expect ≤ 5 s and ≤ 1 s).

## Walk

1. **Home page (Owner)** — sign in: *Today at a glance* replaces the old statistics card; compare with the waiting
   list below: Waiting, In chair and Completed equal its groups; No-shows + Cancelled + Rescheduled equal its *No-show
   / Cancelled* group (SC-003). Note *As of HH:mm*. 0 clicks (SC-001).
2. **Live change** — as the Receptionist (second browser), check a patient in and record a payment of 100 cash;
   within a minute the owner's card shows one more waiting and 100 more revenue (SC-005). Open *Cash summary* for
   today: its net equals the card's patient revenue.
3. **Owner workflow** — click *Today's revenue* → Revenue on *Today* (1); switch the period to *This month*;
   *Patients* tab (2); *Appointments* tab (3) — the §1 workflow in 3 clicks (SC-002). The address carries the tab and
   period; reload keeps them.
4. **Revenue (Owner)** — check *Net billed* = billed − credit notes, *Collected* = from patients + from insurers, the
   collection ratio, and the *vs* hint (this month vs the same days last month). Switch grouping Day → Week → Month.
   Click a day row → that day's cash summary (1 click).
5. **By doctor** — the two doctors, *Not linked to a provider* (the manual invoice) and *Insurance companies*; the rows
   add up to the totals. Open *My income* for Dr A, same period: billed and collected equal Dr A's row — including the
   plan invoice (SC-003, R3). Click Dr A's name → the whole report filters to Dr A (insurer figures disappear).
6. **By service** — services with quantity and amount; switch to *Categories*; the *Invoice discounts*, *VAT* and
   *Credit notes* rows make the table add up to *Net billed*. *By payment method* adds up to *Collected*.
7. **Patients** — new vs returning with the chart; *Where patients come from*: the six sources + *Not recorded*, with
   *Had a first visit*.
8. **Appointments** — status counts, *Rescheduled* apart, the two rates and *Not closed*; *By doctor*; the reminders
   card (with vs without). **No-shows** list: a rebooked one shows its new date; on another press *Rebook* → the
   booking dialog opens with the patient, the doctor and the link → book (3 clicks). *Repeated no-shows* lists the
   patient with 3+.
9. **Outstanding (Owner)** — largest first, ages in the five buckets, *Credits due to patients* apart, *Insurers owe*
   → *Receivables* (1 click). Set the minimum to 100 → small balances drop out, *N patients below the minimum* shows.
   *Send payment reminder* on a row → the 023 dialog pre-filled → *Send* (2 clicks). A patient name → hub *Billing*
   tab.
10. **Export and print** — *Download CSV* on *By doctor* (1 click) → open in Excel: columns in English, totals row,
    amounts as numbers. Switch to Arabic and download *Outstanding* → Arabic column names and names intact. *Print* on
    each tab → bilingual PDF with letterhead, period, branch and generated time (1 click). *Audit log*: one `export`
    per download, one `print` per print (SC-007).
11. **Doctor** — home page: *My day at a glance* (own appointments, own new patients, own revenue, outstanding on own
    invoices; no *Insurers owe*). *Reports*: Revenue, Patients, Appointments only; *By doctor* shows only their row;
    no acquisition. Change the address to `provider_id=<other doctor>` → refused, nothing shown (SC-004).
12. **Accountant** — home page: the finance dashboard (no placeholder zeros); *Reports*: Revenue and Outstanding only;
    `/reports?tab=appointments` opens Revenue; the API refuses `/reports/appointments` (403).
13. **Receptionist / Assistant** — no *Reports* entry; home page unchanged (021 card); `/reports` → back to the
    dashboard; the API refuses every `/reports` route.
14. **Edge cases** — a holiday with no appointments → zeros, rates *—*; a custom range of 400 days → refused naming
    *To*; Day grouping over 4 months → refused; a future month → bookings only, money zeros.
15. **Arabic** — repeat 1, 4 and 9 in Arabic: RTL layout, charts mirrored (first period on the right), Arabic-Indic
    digits in money and percentages, Arabic period names and column headers.

## Automated checks

`cd server; npm test` (reports suites: period rules + fixture parity, dashboard vs Today board, revenue sums and
reconciliation, attribution parity with provider income, by-service reconciliation, appointments counting and rates,
reminders, no-shows, patients new/returning and acquisition, outstanding ageing and credits, scopes, cache and
invalidation, CSV writer and formula guard, report-event print, §20 replay, §21 Reporting #1–#18) · `npm run lint` ·
`npm run build`; `cd client; npm test; npm run lint; npm run build`.
