# Feature Specification: Reporting Dashboard

**Feature Branch**: `025-reporting-dashboard`

**Created**: 2026-10-08

**Status**: Draft

**Input**: User description: "Reporting dashboard — implements Spec §15 Module 11 (daily dashboard metrics table; revenue, appointment and patient report tables; all /api/v1/reports endpoints; Redis caching strategy) and the Owner workflow from §1; covers phases.md Phase 5 "Daily dashboard", "Revenue reports", "Appointment reports" and "Patient reports". Respect the §20 rule that Doctors see summary-only reports and Accountants see financial reports only." (Full prompt in `specs/README.md` § 025.)

**Source**: MVP Phase 5 (Communication & Reports) — the last module of the MVP (owner, 2026-10-08: "don't stop until
you finish all the project"). The clinic now books, treats, bills, collects and messages, but the owner still cannot
answer the questions an owner asks every day: *How much did we bring in today? Who owes us money? Are we getting new
patients? How many patients did not turn up, and which doctor is busiest?* The home page of an accountant still shows
four placeholder zeros (021). The MVP's critical path (§22 step 22: "Owner views daily dashboard with accurate
metrics") and the §1 Owner workflow (*Dashboard → Revenue → Patients → Appointments*) need this feature.

**Spec sections implemented**:
- §15 Module 11: the daily dashboard metrics table; the revenue, appointment and patient report tables; the eight
  `/api/v1/reports` endpoints; the Redis caching strategy. Amended (**v1.20**) to make every metric precise (what is
  counted, on which date, in which time zone), to set the role scopes, exports and print, and the cache rules.
- §1 Owner workflow (*Dashboard → Revenue → Patients → Appointments*).
- §8 rule 19 / §15 v1.16 note: the clinic dashboard of 021 receives the report metrics; the placeholder dashboard is
  retired.
- §12 rule 25: provider attribution of plan invoices (amended in v1.20 so *My income* and the reports agree).
- §19: report indexes. §20: Reports Read notes (b) and (c) made precise. §21: new Reporting edge cases. §17: report
  exports and prints are recorded.

**phases.md items covered**: Phase 5 — Daily dashboard, Revenue reports, Appointment reports, Patient reports. Also
the dashboard part of Phase 6 *Redis caching implementation* (the note there says "dashboard caches arrive with" this
feature).

**MVP spec amendment (v1.20, applied before planning — constitution I)**: §15 *Reporting Amendment* (metric
definitions, rules, endpoints, scopes, caching and invalidation, exports, time zone); §12 rule 25 attribution note;
§19 indexes; §20 Reports notes; §21 Reporting edge cases. (v1.19 is feature 024, segmentation and consent, written in
parallel; the document's version line is set to 1.20 when both are merged.)

**Builds on**: 021 clinic dashboard (*My card*, *Today* statistics, waiting list, pre-visit panel) and the report
pipeline (bilingual PDFs); 022 invoices, payments, refunds, credit notes, insurer payments, cash summary, *My income*,
insurer receivables; 023 messages (reminders) and the send dialog; 007/015/021 appointments (statuses, reschedule,
rebooking); 008 patients (registration, referral source); 009/021 encounters (completed visits, visit category).

**Out of scope**:
- Stored or scheduled reports (e-mailed every morning), report subscriptions, a report builder or pivot tables.
- Accounting statements (profit and loss, balance sheet, expenses, payroll, VAT returns) — §23 *Advanced Business*.
- Treatment-plan case acceptance, recall and hygiene re-appointment rates, chair utilisation, production goals and
  targets, demographics (age/gender/city breakdowns — 024 segments do the filtering), referral rewards.
- Business-intelligence exports to external tools (BI is §23), live-updating (push) dashboards, dark mode (§23).
- Insurance claim analytics beyond the existing receivables page (claims are §23).

## Decisions taken for the owner (no clarification session — owner asked not to stop, 2026-10-08)

Each is the default a clinic of this kind expects (dental-practice KPI practice: *production*, *collections*,
collection ratio, receivables by age, new patients, broken-appointment rate); the owner can change any of them at the
quickstart walk.

- **D1 — Two money measures, always side by side.** *Billed* (what the clinic charged — "production"): issued
  invoices on the day they were issued, cancelled invoices left out, credit notes subtracted on the day they were
  written (*net billed*). *Collected* (what came in — "collections"): patient payments less refunds on their payment
  date, plus insurance-company payments on their payment date. *Today's revenue* on the dashboard is today's
  *collected*. The **collection ratio** (collected ÷ net billed) is shown with every period total.
- **D2 — VAT is shown, never hidden.** Billed amounts are the invoice totals (VAT included) with the VAT part shown
  beside them; per-service amounts are before VAT and before invoice-level discounts, with reconciling rows
  (*Invoice discounts*, *VAT*, *Credit notes*) so every table adds up to the billed total.
- **D3 — Who a sum of money belongs to (provider attribution).** An invoice belongs to the provider of its visit;
  an invoice made from a treatment plan (no visit) belongs to the plan's provider; any other invoice is *Not linked
  to a provider*. The same rule now drives *My income* (022), so a doctor's row in the reports equals their *My
  income*. Money collected from patients follows its invoice; insurance-company payments are lump sums and are shown
  as one *Insurance companies* row, not split by doctor.
- **D4 — What each role sees (§20 (b) and (c)).** Owner and Admin: everything, clinic-wide. **Doctor (summary)**: their
  own practice only — their own appointments, the patients they saw, the money attributed to them — as totals and
  breakdowns; never another provider's figures and never a list of patients with money owed. **Accountant
  (financial)**: the money — the dashboard's money figures, every revenue report and the outstanding balances — and
  no appointment or patient reports. A user whose roles give both (b) and (c) gets (c). Receptionists and assistants
  have no reports (their home page keeps 021's figures).
- **D5 — One set of numbers on the home page.** For Reports Read holders who also read appointments (Owner, Admin,
  Doctor), 021's *Today* statistics card becomes **Today at a glance**: every §15 figure plus 021's figures (in chair,
  new consultations, follow-ups) in one card, so no figure appears twice. Receptionists and assistants keep 021's
  card. Reports Read holders without Appointments Read (the accountant) get a **finance dashboard** instead of the
  placeholder zeros; users with neither get a greeting with their quick links and no fake figures.
- **D6 — Which branch.** The dashboard is the user's branch (like the waiting list). Reports cover the whole
  organisation by default, with a branch filter offered when the organisation has more than one branch.
- **D7 — Periods.** Presets *Today*, *This week* (weeks start on Sunday, as the calendar), *This month* (the
  default), *Last month*, *This year*, and *Custom* (at most 366 days). Rows are grouped by day, week or month,
  chosen automatically from the length (up to 31 days by day, up to 92 days by week, longer by month) and changeable.
  Every day boundary is the organisation's time zone.
- **D8 — Compared with the period before.** Headline totals show the change against the previous period:
  month-to-date and whole months against the same days of the previous month, year-to-date against the same days of
  the previous year, any other range against the equally long range just before it.
- **D9 — Counting appointments fairly.** An appointment cancelled because it was rescheduled is a move, not a lost
  appointment: it is counted apart as *rescheduled* and left out of every other count and rate. Rates (no-show,
  cancellation) are worked out over **settled** appointments only — dated before today, or today and already
  completed, cancelled or marked no-show — so future and still-open bookings never dilute them; past appointments
  never closed are shown as *Not closed* so the front desk can tidy them.
- **D10 — New and returning patients.** A patient seen in the period (a completed visit) is *new* when that is their
  first completed visit ever with the clinic, otherwise *returning*. Registrations are counted separately, with how
  many of them already had a first visit (*converted*).
- **D11 — Outstanding balances.** What patients owe: the patient balance of issued, part-paid and overdue invoices,
  per patient, aged by days past the due date (*Not yet due*, 1–30, 31–60, 61–90, over 90 days). Credits due back to
  patients are not netted against debts; they are counted apart. What insurance companies owe is shown as one total
  linking to the existing *Receivables* page.
- **D12 — Freshness.** The dashboard is cached for up to 5 minutes and cleared at once by any change to the branch's
  appointments, patients, invoices or payments; reports are cached for up to 10 minutes per filter set. Every figure
  says when it was worked out, and *Refresh* recomputes it immediately.
- **D13 — Export and print.** Every report table downloads as a CSV file (opens in Excel with Arabic intact, column
  names in the user's language) and every report tab prints as a bilingual PDF through the existing report
  pipeline. Each download and print is recorded in the audit log; looking at a report on screen is not (like any
  list).
- **D14 — Reminders and no-shows.** The appointment report shows how many settled appointments had a reminder sent
  (023) and the no-show rate with and without one — the evidence that reminders work. No message figures are added
  to the dashboard (the *Messages* page and the daily failure notification already cover them).
- **D15 — Every figure leads somewhere.** A dashboard figure opens the report or page behind it in one click; report
  rows open their source (a day → that day's cash summary; a doctor → the reports filtered to them; a patient → their
  file's *Billing* tab; a no-show → *Rebook*).
- **D16 — Nothing new is stored.** Figures are computed from the existing records each time (and cached); no
  summary tables. Only database indexes are added so year-long reports stay quick.
- **D17 — Charts.** Simple bar charts drawn by the application (no charting library), always next to the table of the
  same figures; the table is the accessible and printable form.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The owner's day at a glance (Priority: P1)

The owner signs in in the morning, or opens the home page between patients, and sees at once how the day is going:
how many appointments today, who is coming in the next hour, who is waiting, how many are done, cancelled or did not
come, how many new patients registered, how much money came in today and how much patients still owe. Each figure is
a link to the detail behind it.

**Why this priority**: §15 *Daily Dashboard*, §22 step 22, §1 Owner workflow step 1; the owner has no other screen
that answers "how is today going".

**Independent Test**: as the owner, with a seeded day (appointments in every status, two registrations, payments and
a refund, one insurer payment, open balances), open the home page and compare every figure with the waiting list,
the cash summary and the invoices list for the same day.

**Acceptance Scenarios**:

1. **Given** a branch day with 12 appointments (1 cancelled by the patient, 1 moved by a reschedule, 1 no-show,
   3 completed, 2 waiting, 1 in the chair, 3 not arrived of which 2 start within the next hour), **When** the owner
   opens the home page, **Then** *Today at a glance* shows 11 appointments today, 2 upcoming in the next hour,
   2 waiting, 1 in chair, 3 completed, 1 cancelled, 1 no-show, 1 rescheduled, and the new consultations and
   follow-ups as 021 counted them.
2. **Given** two patients registered today at the branch and one yesterday, **Then** *New patients today* is 2.
3. **Given** today's patient payments of 500 and 300, a refund of 100 and an insurance-company payment of 1 000 at the
   branch, **Then** *Today's revenue* is 1 700, with "of which 1 000 from insurance companies", and its patient part
   (700) equals the cash summary's net for the branch and day.
4. **Given** issued invoices with patient balances of 200, 0 and 450 and a credit due of 50, **Then** *Outstanding
   payments* is 650 and *Insurers owe* shows the insurers' pending total.
5. **Given** the dashboard is open, **When** the receptionist checks a patient in or records a payment, **Then** the
   next refresh of the dashboard (the waiting list refreshes at least once a minute) shows the change.
6. **Given** the owner clicks *Today's revenue*, **Then** the revenue report opens on *Today*; *New patients* opens
   the patient report on *Today*; *No-shows* opens the appointment report's no-show list on *Today* — one click each.

---

### User Story 2 - Revenue: billed, collected, by doctor, by service, by method (Priority: P1)

The owner (and the accountant) opens *Reports → Revenue*, picks a period (this month by default) and sees billed and
collected money per day, week or month with the collection ratio and the change against the previous period; then how
much each doctor billed and collected, which services and categories brought the money in, and how it was paid (cash,
card, bank transfer, other, insurance companies).

**Why this priority**: §15 *Revenue Reports* (four reports), §1 Owner workflow step 2; the accountant's main tool.

**Independent Test**: seed a month with invoices from visits and from a treatment plan, a manual invoice, credit notes,
payments by every method, refunds and insurer payments; open the revenue report for that month and check every total
against hand-computed figures and against *My income* for each doctor.

**Acceptance Scenarios**:

1. **Given** a month of issued invoices (one later cancelled) and two credit notes, **When** the owner opens *Revenue*
   for the month, **Then** *Billed* is the sum of the non-cancelled invoices' totals by issue date, *Credit notes*
   their sum by their date, *Net billed* the difference, *VAT* the invoices' tax, and *Collected* = payments −
   refunds + insurer payments by payment date; the collection ratio is collected ÷ net billed.
2. **Given** *This month* on 8 October, **Then** each total also shows the change against 1–8 September.
3. **Given** a 10-day range, **Then** the rows are days; a 3-month range shows weeks; a year shows months; the user
   can switch to weeks or months.
4. **Given** invoices from Dr A's visits, a plan invoice of Dr B's plan and a manual invoice, **When** *By doctor* is
   opened, **Then** Dr A's and Dr B's rows show their billed, credit notes and collected-from-patients amounts, the
   manual invoice is in *Not linked to a provider*, insurer payments in *Insurance companies*, and the rows add up
   to the report's totals to the cent; Dr A's row equals Dr A's *My income* for the same period.
5. **Given** *By service*, **Then** each service (and, switched, each category) shows quantity and amount before VAT,
   consultations grouped by visit category, with *Invoice discounts*, *VAT* and *Credit notes* rows so the table
   adds up to *Billed − Credit notes*.
6. **Given** *By payment method*, **Then** cash, card, bank transfer and other show received, refunded and net, and
   insurance companies their payments; the rows add up to *Collected*.
7. **Given** a day row is clicked by a user who may read payments, **Then** that day's cash summary opens.

---

### User Story 3 - Who owes the clinic money (Priority: P2)

The accountant (or the owner) opens *Reports → Outstanding* and sees every patient who owes money, largest first: the
amount, how old the debt is (not yet due, 1–30, 31–60, 61–90, over 90 days past due), how many invoices, the oldest
due date and the last payment. They can raise the minimum amount shown, open the patient's billing tab, or (with
Messages Send) send a payment reminder from the row. The insurance companies' total links to the receivables page.

**Why this priority**: §15 *Patients with Balance* and dashboard *Outstanding Payments*; receivables by age are the
standard collections tool.

**Independent Test**: seed patients with balances in each age bucket, one with a credit due and one with only an
insurer balance; open *Outstanding* and compare amounts, buckets and order.

**Acceptance Scenarios**:

1. **Given** patients owing 1 200 (due 95 days ago), 300 (due in 5 days) and 80, **When** *Outstanding* is opened,
   **Then** they are listed 1 200, 300, 80 with the 1 200 in *over 90*, the 300 in *not yet due*; the totals row
   sums each bucket.
2. **Given** a minimum of 100, **Then** the 80 is not listed and the totals cover the listed patients; the count of
   patients left out is shown.
3. **Given** a patient whose only balance is the insurer's, **Then** they are not listed; *Insurers owe* shows the
   insurer total with a link to *Receivables*.
4. **Given** a patient with a credit due of 50, **Then** they are not listed as owing; *Credits due to patients: 1
   (50.00)* is shown.
5. **Given** the owner presses *Send payment reminder* on a row, **Then** 023's send dialog opens pre-filled with the
   payment-reminder template for that patient (2 clicks to send).
6. **Given** a doctor, **Then** *Outstanding* is not offered and the API refuses it; their dashboard shows only the
   total owed on their own invoices.

---

### User Story 4 - Appointments: status, doctors, no-shows, cancellations (Priority: P2)

The owner opens *Reports → Appointments* for a period and sees how many appointments there were in each status, per
doctor, the no-show and cancellation rates (with the change against the previous period), how many were rescheduled,
whether reminders were sent and how the no-show rate differs with and without a reminder. The *No-shows* list shows
each missed appointment, whether it was rebooked, and the patients who missed three or more; *Rebook* opens the
booking dialog for the patient.

**Why this priority**: §15 *Appointment Reports* (four reports) and `/reports/no-shows`, §1 Owner workflow step 4.

**Independent Test**: seed a month with appointments in every status, a reschedule, a rebooked no-show, reminders sent
for some; open the report and check counts, rates and the no-show list.

**Acceptance Scenarios**:

1. **Given** a month with 100 appointments created (5 cancelled by reschedules), **When** the report is opened,
   **Then** the status counts cover 95 appointments and *Rescheduled* shows 5.
2. **Given** that of 80 settled appointments 8 were no-shows and 12 cancelled, and 15 future or still-open ones,
   **Then** the no-show rate is 10 % and the cancellation rate 15 %, and *Not closed* lists past appointments never
   marked.
3. **Given** two doctors, **Then** *By doctor* shows each doctor's total, completed, cancelled, no-shows and rates.
4. **Given** 50 settled appointments with a reminder sent (2 no-shows) and 30 without (6 no-shows), **Then** the
   report shows 4 % with a reminder and 20 % without.
5. **Given** a no-show already rebooked, **Then** the list shows it as rebooked with the new date; one not rebooked
   offers *Rebook* (for Appointments Create holders), opening the booking dialog with the patient, provider and the
   link to the missed appointment filled in.
6. **Given** a patient with 3 or more no-shows in total, **Then** they appear under *Repeated no-shows* (§21
   Appointment #4).

---

### User Story 5 - Patients: new, returning and where they come from (Priority: P2)

The owner opens *Reports → Patients* for a period and sees how many patients were seen, how many of them were new to
the clinic and how many came back, per period; how many registered, through which referral source (walk-in, social
media, referral, insurance, advertising, other, not recorded), and how many of those registrations already had a
first visit.

**Why this priority**: §15 *Patient Reports* (*New vs Returning*, *Patient Acquisition*), §1 Owner workflow step 3;
new-patient growth is the owner's marketing measure.

**Independent Test**: seed patients with first visits inside and before the period and registrations with each
referral source; open the report and check the counts.

**Acceptance Scenarios**:

1. **Given** 40 patients seen in the month, 12 of them for the first time ever, **Then** *New* is 12 and *Returning*
   28, with the change against the previous period.
2. **Given** a patient who registered last year but had their first completed visit this month, **Then** they count
   as new this month.
3. **Given** 15 registrations (6 social media, 4 referral, 5 not recorded) of which 9 had a first visit, **Then**
   acquisition shows each source with count, share and converted, and 9 converted in total.
4. **Given** weekly grouping, **Then** each week shows its distinct new and returning patients; the period totals count
   each patient once.

---

### User Story 6 - Reports shaped by role (Priority: P2)

A doctor opens the home page and *Reports* and sees only their own practice: their appointments, the patients they
saw, the money attributed to them. The accountant's home page becomes a finance dashboard (today's revenue,
month-to-date billed and collected, outstanding, overdue, insurers owe) and their *Reports* shows *Revenue* and
*Outstanding* only. Receptionists and assistants see no *Reports* entry.

**Why this priority**: §20 notes (b) and (c); without it the reports cannot be given to anyone but the owner.

**Independent Test**: sign in as each of the six system roles and check the home page, the *Reports* entry, the tabs
offered and that the API refuses every out-of-scope request.

**Acceptance Scenarios**:

1. **Given** a doctor, **When** they open *Reports*, **Then** the tabs are *Revenue*, *Patients* and *Appointments*,
   every figure is their own, *By doctor* shows only their row, acquisition by referral source is not offered, and
   asking the API for another provider is refused.
2. **Given** a doctor's home page, **Then** *Today at a glance* shows their own appointments, the new patients among
   them, their collected today and the outstanding on their invoices.
3. **Given** the accountant, **When** they sign in, **Then** the finance dashboard is shown (no placeholder zeros);
   *Reports* offers *Revenue* and *Outstanding*; the appointment and patient reports are refused by the API.
4. **Given** a receptionist or an assistant, **Then** there is no *Reports* entry, their home page is unchanged (021),
   and every `/reports` request is refused.
5. **Given** a custom role holding Reports Read with the (c) qualifier, **Then** it behaves as the accountant's.

---

### User Story 7 - Download and print a report (Priority: P3)

The accountant downloads the revenue table as a spreadsheet for the external accountant, and the owner prints the
month's report for the partners' meeting. The file opens in Excel with Arabic names intact; the PDF carries the clinic
header, the period, the branch and when it was produced, in the user's language.

**Why this priority**: §15 (reports leave the system for meetings and bookkeeping); D13.

**Independent Test**: download each table's CSV in English and Arabic and open it; print each tab; check the audit
log.

**Acceptance Scenarios**:

1. **Given** the revenue report in Arabic, **When** *Download CSV* is pressed on *By doctor*, **Then** a file with
   Arabic column names, the same rows and totals, amounts as plain numbers and dates as YYYY-MM-DD is downloaded.
2. **Given** a patient name starting with "=", **Then** the CSV cell cannot run as a spreadsheet formula.
3. **Given** *Print*, **Then** a bilingual PDF of the tab (header, period, branch, generated time, the tables) is
   produced and an audit entry `print` records which report and period.
4. **Given** any CSV download, **Then** an audit entry `export` records the report, the table and the filters.

---

### Edge Cases

- A day with no appointments, payments or registrations → every figure is 0 (not blank); rates with no settled
  appointment show "—", not 0 % or an error.
- A holiday → the dashboard shows the day as closed (021) with whatever appointments exist.
- An appointment rescheduled to another day → the old one is *rescheduled* on its day; the new one counts on its own
  day in its own status.
- An invoice issued in one period and cancelled in a later one → left out of *Billed* for both (reports describe the
  invoices as they stand now); its credit notes, if any, cannot exist (a credited invoice cannot be cancelled).
- A credit note written in a later period than its invoice → reduces *Net billed* in the period it was written.
- A refund in a later period than its payment → reduces *Collected* in the refund's period.
- A zero-total invoice (free follow-up issued as paid, §21 Billing #3) → counted as an invoice, adds 0.
- A no-charge visit (no invoice, §12 rule 27) → adds no money; counts as a completed visit for new/returning.
- Insurer payment not fully allocated → its whole amount is in *Collected* (by payment date) and in *Insurance
  companies*; no doctor receives any of it.
- A plan invoice whose plan's provider has since left → attributed to that provider (named, marked inactive).
- A visit whose provider was changed while open (§21 Encounter #4) → its invoice belongs to the visit's provider as
  it stands.
- A patient registered by mistake and then deactivated the same day → still counted as a registration (registration
  happened); merging duplicates is out of scope.
- A patient seen at two branches in the period → counted once in the organisation-wide report; once per branch when a
  branch is chosen; *new* is decided across the whole organisation.
- The organisation's time zone is not the server's → every "today", period boundary and issue day is the
  organisation's local day (an invoice issued at 00:30 local time belongs to that local day).
- A period longer than 366 days, a start after the end, or day grouping over more than 92 days → refused with the
  field named.
- A future period → appointments show their booked statuses; money figures are 0; rates show "—".
- The cache store is unavailable → figures are computed directly; the page still works (slower).
- A doctor asks for another provider's figures (by changing the address) → refused, nothing shown.
- A user holding Reports Read through two roles, (b) and (c) → treated as (c).
- A provider with no appointments or money in the period → listed with zeros in *By doctor* only if active;
  inactive providers appear only when they have figures.
- Very large clinics (a year: 25 000 appointments, 20 000 invoices) → reports still answer within the time in SC-006.

## Requirements *(mandatory)*

### Functional Requirements

**Daily dashboard (§15 *Daily Dashboard*)**

- **FR-001**: The system MUST provide today's dashboard figures for a branch (the user's own by default) and day (the
  organisation's today): appointments today (every status except reschedule moves), upcoming in the next 60 minutes
  (scheduled or confirmed, starting from now), waiting (checked in), in chair (in progress), completed, cancelled,
  no-shows, rescheduled, new consultations and follow-ups (021), new patients today (registered at the branch that
  local day), today's revenue (collected that day at the branch, with the insurance-company part), outstanding
  payments (patient balances > 0 of the branch's issued, part-paid and overdue invoices) and insurers owe.
- **FR-002**: The appointment figures MUST be counted from the same appointments as the waiting list for the same
  branch, day and user (021), so the two never disagree.
- **FR-003**: For Reports Read holders who read appointments, the home page MUST show these figures in one *Today at
  a glance* card in place of 021's statistics card; users without Reports Read keep 021's card unchanged (D5).
- **FR-004**: Reports Read holders without Appointments Read MUST get a finance dashboard: today's revenue,
  month-to-date billed and collected with the collection ratio, outstanding payments, overdue (past due), insurers
  owe, and links to *Reports*, *Cash summary*, *Invoices* and *Receivables* (as their grants allow).
- **FR-005**: Users with neither Reports Read nor Appointments Read MUST see a greeting and their quick links, without
  placeholder figures.
- **FR-006**: Every dashboard figure MUST open the report or page behind it in one click (D15).
- **FR-007**: The dashboard MUST reload with the waiting list (at least once a minute) and on *Refresh*, and show when
  its figures were worked out; a failed reload keeps the last figures with a notice.

**Revenue (§15 *Revenue Reports*)**

- **FR-008**: The revenue report MUST give, for a period and grouping (day, week, month), per row and in total:
  billed, credit notes, net billed, VAT, collected from patients (payments − refunds), collected from insurance
  companies, total collected and the collection ratio (D1, D2).
- **FR-009**: Billed MUST count issued invoices (status issued, part-paid, paid, overdue or refunded) on the local day
  of their issue, cancelled invoices excluded; credit notes on the local day they were written; payments and refunds on
  their payment date; insurer payments on their payment date.
- **FR-010**: Headline totals MUST show the change against the previous period as defined in D8.
- **FR-011**: Revenue by doctor MUST attribute each invoice per D3 and give, per provider, the number of completed
  visits, billed, credit notes, net billed and collected from patients, plus *Not linked to a provider* and
  *Insurance companies* rows, adding up to the report's totals; it MUST accept a provider filter.
- **FR-012**: A provider's billed and collected-from-patients figures MUST equal their *My income* figures for the same
  period; *My income* MUST attribute plan invoices to the plan's provider (§12 rule 25 as amended).
- **FR-013**: Revenue by service MUST give, per service (or per service category), the quantity and the amount before
  VAT and invoice-level discounts (patient + insurer shares of the lines), consultations grouped by visit category,
  lines without a service by their description, with reconciling rows (*Invoice discounts*, *VAT*, *Credit notes*)
  adding up to net billed.
- **FR-014**: Revenue by payment method MUST give received, refunded and net per patient payment method (cash, card,
  bank transfer, other) and the insurance companies' payments, adding up to total collected.
- **FR-015**: A day row MUST open that day's cash summary (for the report's branch, else the user's) for Payments
  Read holders; a doctor row MUST filter the reports to that doctor.

**Outstanding (§15 *Patients with Balance*)**

- **FR-016**: The outstanding report MUST list patients whose summed patient balance over issued, part-paid and
  overdue invoices is above a minimum (default 0.01), largest first, paged, with number, name, phone, invoices owed,
  outstanding, the five age buckets (D11), oldest due date and last payment date; totals for the whole filtered list.
- **FR-017**: Credits due to patients MUST be counted and summed apart, never netted; patients owing only through
  insurers MUST NOT be listed; the insurers' pending total MUST be shown with a link to *Receivables*.
- **FR-018**: Each row MUST open the patient's *Billing* tab, and, for Messages Send holders, offer *Send payment
  reminder* opening 023's send dialog pre-filled (payment-reminder type, that patient).

**Appointments (§15 *Appointment Reports*, `/reports/no-shows`)**

- **FR-019**: The appointment report MUST give, for a period (appointment dates), counts per status, rescheduled
  moves apart (D9), the number of settled appointments, not-closed past appointments, the no-show rate (no-shows ÷
  settled) and the cancellation rate (cancelled ÷ settled), with the change against the previous period, and a trend
  per day/week/month.
- **FR-020**: The report MUST give, per provider, total, completed, cancelled, no-shows, no-show rate and cancellation
  rate; it MUST accept a provider filter.
- **FR-021**: The report MUST give the number of settled appointments with a reminder sent (a 24-hour or 2-hour
  reminder of 023 that reached *sent*, *delivered* or *read*) and the no-show rate with and without one (D14).
- **FR-022**: The no-show report MUST list the period's no-show appointments (date, time, patient, provider, the
  patient's total no-shows, the rebooking if any), paged, and the patients with 3 or more no-shows in total; a row not
  rebooked MUST offer *Rebook* (Appointments Create) opening the booking dialog with the patient, provider and
  `rebooked_from` filled (021 rule 17).

**Patients (§15 *Patient Reports*)**

- **FR-023**: The patient report MUST give, for a period, the patients seen (distinct patients with a completed visit
  dated in it), new (first completed visit ever in the organisation within the period) and returning, with the
  change against the previous period and a trend per day/week/month (D10).
- **FR-024**: The patient report MUST give registrations in the period by referral source (the six sources and *not
  recorded*) with count, share and converted (had a completed visit by now) (D10).

**Scope and access (§20 Reports Read (b), (c))**

- **FR-025**: Every report route MUST require Reports Read and narrow its answer by the grant's scope (D4): `all` —
  everything; `summary` — the caller's own appointments, visits and attributed money (on the dashboard: new
  patients = those registered that day with an appointment with the caller; outstanding = balances of invoices
  attributed to the caller; no insurer figures), provider filter fixed to the caller, no outstanding report, no
  acquisition; `financial` — dashboard money figures, revenue reports and the
  outstanding report only.
- **FR-026**: A request outside the caller's scope (another provider, an appointment or patient report for (c), the
  outstanding report for (b)) MUST be refused (403), never answered with partial data.
- **FR-027**: The *Reports* page MUST offer only the tabs the caller's scope allows, in the §1 Owner order (Revenue,
  Patients, Appointments, Outstanding); a link to a tab not allowed opens the first allowed tab.
- **FR-028**: A user whose roles grant Reports Read with both (b) and (c) MUST be treated as (c).

**Periods, branches and time (D6, D7)**

- **FR-029**: Reports MUST accept a period (from, to; at most 366 days, from ≤ to), a grouping (day — at most 92
  days —, week, month) and a branch (any branch of the organisation; all branches when omitted); the dashboard a
  branch and a date.
- **FR-030**: Every day boundary (today, period ends, the day of an issue, a registration or a credit note) MUST be the
  organisation's local day in its time zone.
- **FR-031**: The report's filters (tab, period, grouping, branch, provider) MUST be carried in the page address so a
  report can be bookmarked and shared.

**Caching and freshness (§15 *Redis Caching Strategy*)**

- **FR-032**: Dashboard figures MUST be cached for at most 5 minutes per branch, day and scope, and cleared when the
  branch's appointments, patients, invoices, credit notes, payments or insurer payments change.
- **FR-033**: Report results MUST be cached for at most 10 minutes per report, filter set and scope; a *Refresh*
  MUST recompute and replace them.
- **FR-034**: Every answer MUST carry the time its figures were worked out; a cache failure MUST never fail a request.

**Export, print and audit (D13, §17)**

- **FR-035**: Every report table MUST be downloadable as CSV (UTF-8 with byte-order mark, column names and labels in
  the requester's language, amounts as plain numbers with two decimals, dates YYYY-MM-DD, text cells that could run as
  formulas neutralised) with the same scope and filters as on screen.
- **FR-036**: Every report tab MUST print as a bilingual PDF (clinic header, period, branch, generated time, tables)
  through the existing report pipeline.
- **FR-037**: Each CSV download MUST be audited as `export` and each print as `print`, naming the report, table and
  filters; on-screen report reads MUST NOT be audited.

**Presentation, language and access**

- **FR-038**: Every label, period name, status, method and source MUST be in English and Arabic; amounts in the
  organisation's currency and the user's number format; the layout MUST mirror in Arabic.
- **FR-039**: Charts MUST sit next to the table of the same figures, use the design tokens, name every series in a
  legend and offer the values on hover/focus; the table is the accessible form.
- **FR-040**: The *Reports* entry MUST be in the navigation for Reports Read holders, after the dashboard.

### Key Entities *(include if feature involves data)*

No new records are stored. The reports read existing entities:

- **Appointment** (status, date, start time, provider, branch, reschedule and rebooking links).
- **Patient** (registration date, branch, referral source, no-show count, status).
- **Encounter / visit** (status completed, visit date, provider, branch, visit category).
- **Invoice, invoice line, credit note** (status, issue time, totals, VAT, patient and insurer balances, due date,
  visit or treatment plan, line shares, service).
- **Payment and refund** (kind, method, amount, payment date, invoice).
- **Insurer payment** (amount, payment date, method, branch).
- **Message** (023: appointment reminders and their status).
- **Treatment plan** (its provider, for attribution of plan invoices).
- **Report result** (computed, cached for minutes): the figures of one report for one filter set and scope, with the
  time they were worked out.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: The owner sees all of §15's daily figures on the home page with no click, within 2 seconds of opening
  it on a branch with 150 appointments that day.
- **SC-002**: From the home page the owner follows the §1 Owner workflow — revenue, patients, appointments — in 3
  clicks (one per report).
- **SC-003**: For a seeded month the figures reconcile to the cent: doctor rows (with the two reconciling rows) add up
  to the revenue totals; service rows with the reconciling rows equal net billed; payment-method rows equal total
  collected; each doctor's row equals their *My income*; the dashboard's patient revenue equals the cash summary's
  net; the dashboard's waiting, in-chair and completed counts equal the waiting list's groups, and its no-show,
  cancelled and rescheduled counts add up to the waiting list's *No-show / Cancelled* group.
- **SC-004**: 0 out-of-scope figures: the §20 replay shows every report route refusing the roles without Reports Read
  and every out-of-scope request of the doctor and the accountant.
- **SC-005**: A check-in or payment is visible on the dashboard at its next refresh (within 1 minute); a report
  reflects any change within 10 minutes, or at once after *Refresh*.
- **SC-006**: A year-long report for a clinic with 25 000 appointments and 20 000 invoices in the year answers within
  5 seconds when computed and within 1 second when cached.
- **SC-007**: Every report table downloads as a CSV that opens in Excel with Arabic text intact, and every tab prints in
  both languages; 100 % of downloads and prints appear in the audit log.
- **SC-008**: Every §21 Reporting edge case has an automated test.

## Assumptions

- One currency per organisation (the organisation's), so money never needs converting.
- The organisation's time zone (`Asia/Riyadh` by default) is the clinic's day for every figure; all branches of an
  organisation share it.
- Weeks start on Sunday (the calendar of 007 and Saudi practice); months are calendar months.
- Reports describe the records as they stand now (a later cancellation or correction changes an earlier period's
  figures); they are management reports, not an accounting ledger.
- The clinic's volume is that of a small to mid-size clinic (tens of thousands of appointments a year); computed
  figures with short caching are fast enough, so no stored summaries are needed.
- Reminders count only from feature 023 onwards; periods before it show no reminder figures ("—").
- Referral source is recorded at registration (008); patients registered without one are *not recorded*.
