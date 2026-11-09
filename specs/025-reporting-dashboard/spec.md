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

## Decisions made during implementation

- **I1 (T001)** — baseline: `master` after the 024 merge (`44c2a0d`) was merged into this branch before implementing;
  the code is identical to the 024 merge, whose full runs were green the same day (server 208 suites / 4133 tests + the
  skipped performance suite; client 224 files / 2253 tests, 1 skip; lint and build clean) — recorded instead of a
  second identical run (the machine is short of memory).
- **I2 (T002)** — the migration folder is `20261008140000_reporting_indexes`, after 024's
  `20261008130000_segmentation` (merged first), so the recorded history stays chronological (research R20 of 024).
- **I3 (T004)** — `server/src/shared/csv.ts` already exists from 024 (`toCsv(rows, { headers?, guardFormulas? })`,
  re-exported by `modules/clinical-exchange/csv.ts`). 025 reuses it instead of re-defining the signature: report CSVs
  call `toCsv(rows, { headers: { key: label, … }, guardFormulas: true })` — the same column order, BOM, CRLF, quoting,
  `;`-joined arrays and text-only formula guard the task describes (numbers untouched). The 021 exports keep their
  behaviour (no guard), as 024 left them.
- **I4 (T002)** — `prisma migrate dev` refuses in the non-interactive shell, so the migration SQL was generated with
  `prisma migrate diff --from-url <dev db> --to-schema-datamodel prisma/schema.prisma --script` (exactly the five
  `CREATE INDEX` statements), applied with `prisma migrate deploy`; the diff is empty afterwards.
- **I5 (T004)** — report amounts are 2-decimal strings; written as text a negative one (`-739.13`, the signed
  reconciling rows) would be taken for a formula by the guard, and written as a JS number it loses its trailing zeros.
  `shared/csv.ts` gains `csvNumber(value)` (a `CsvNumber` cell written as is, never guarded or quoted; anything that is
  not a plain decimal stays text). `toCsv`'s signature is unchanged; report CSVs wrap amounts with `csvNumber`.
- **I6 (T003)** — period rules as implemented: a period's length counts both ends (a 31-day month groups by day; 366
  days is allowed, 367 refused); `rate(part, whole)` is `null` for `whole ≤ 0` (the amendment's collection ratio is
  "—" when net billed ≤ 0), rounded as `round(part × 10 000 / whole) / 10 000`; the comparison rules apply in the
  amendment's order — whole month, then month-to-date (from the 1st, same month), then from 1 January in the same year —
  so 1–31 January compares with December and 1–10 January with 1–10 December.
- **I7 (T008)** — report module skeleton: period field errors are 422 `errors.validation_error` with the field keys
  (as express-validator's 422s); a Reports Read scope other than `all` / `financial` reads as `summary` (the narrowest);
  `summary` always runs with `provider_id` = the caller; with only `to` given, `from` is the 1st of `to`'s month; the
  validators refuse impossible dates (`2026-02-30`); the cache key leaves out `fresh`, `format` and `part` but keeps
  `skip` / `take`; `generated_at` is the wall-clock time the loader ran (not `reportClock`), so a recompute is visible
  even under a fixed test clock. `report` was added to the audit `ENTITY_TYPES` (filterable in the audit log; client
  label `audit.entities.report`). Routes are wired as `router.get(path, ...reportGuard(validateX), reportHandler(fn))`.
- **I8 (T010)** — `--color-chart-1..3` alias `research-1..3`. The dataviz validator (light, surface `#ffffff`, all
  pairs) passes lightness, chroma, colour-blind (worst ΔE 9.2) and normal-vision (worst ΔE 24.0) separation; `chart-3`
  is 2.82:1 on the surface (WARN), so every chart keeps its legend, its hover/focus values and the table beside it (a
  darker green passed 3:1 but dropped the colour-blind separation to ΔE 6.5). A `--radius-bar: 4px` token gives the
  bars their rounded data end (arbitrary radii are forbidden). The value axis is rounded up to 1 / 2 / 2.5 / 5 × 10ⁿ
  (`niceMax`) and bars are scaled to it, so the axis labels are true; values ≤ 0 draw no bar; data that is empty or all
  zeros shows *No data for this period* (`ui.bar_chart.empty`). The tooltip is shown on hover and on keyboard focus,
  hidden on blur, leaving or Escape.
- **I9 (T011, T012)** — client plumbing: the provider filter's list comes from `GET /billing/provider-income`
  `providers` (the organisation's active providers; Invoices Read at full scope — Owner, Admin, Accountant), since
  `GET /providers` needs Appointments Read, which the accountant lacks; branches from `GET /branches`.
  `ReportFilters` takes the failed request as `error` and maps it with `useFieldErrors` (an error on a control not on
  screen — the dates of a preset — shows in an `Alert`). The address stores a preset by name only (its dates follow the
  day the link is opened) and a custom period by its dates; choosing *Custom* writes the dates on screen. Tab bodies are
  registered in `TAB_BODIES` in `Reports.tsx` against the `ReportTabProps` contract (`filters`, `scope`, `onGenerated`
  for the header's *As of* + *Refresh*, `onError` for the field errors, `onFilter` to narrow the page); a tab without
  a body shows the empty state, and only the open tab's body is mounted. `useReport` compares its deps by value and
  derives `loading` from the settled request (no state set inside effects). `usePermissions().scopeOf` reads a session
  stored without scopes as `all` (the API decides anyway). The client keys `reports.sources.*` and
  `reports.patients.acquisition` / `registered` were added with T012 (the gallery's horizontal `BarChart` uses them).
- **I10 (T014, T020)** — a credit note counts as `patient_amount + insurer_amount`: those amounts already include their
  tax (`patient_tax` / `insurer_tax` are the tax parts inside them — a full credit of a 115.00 invoice is
  `patient_amount` 115.00 with `patient_tax` 15.00), so the amendment's "+ `patient_tax` + `insurer_tax`" would count the
  tax twice. *Net billed*, the by-doctor rows and the by-service `credit_notes` row all use this one amount.
  **Owner-confirmed 2026-10-09**: amounts-only is correct, no change needed.
- **I11 (T014)** — dashboard: `total` = 021's `booked` + the cancellations that are not reschedule moves (a move is a
  `cancelled` appointment named in another's `rescheduled_from`); `upcoming_next_hour` = scheduled/confirmed with
  `start_time` in [now, now + 60 min) by `HH:mm` on the reports' clock (the window ends at midnight), `null` for any
  other `date`; `outstanding`, `overdue` (open invoices whose `due_date` is before the organisation's today) and
  `insurers_owe` are balances as they stand now, whatever `date` is asked (balances have no history); `month_to_date`
  runs from the 1st of `date`'s month to `date`. `summary`: appointment figures from `todayStats` own scope plus the
  caller's own cancelled / rescheduled / upcoming, `new_today` = the day's registrations at the branch with an
  appointment with the caller at the branch that day, money attributed to the caller on the branch's invoices
  (patient payments only), insurer figures `null`. `financial`: `appointments` and `patients` `null`.
- **I12 (T020)** — by doctor: with a provider (a filter, or the doctor's own scope) only that provider's row — even all
  zeros —, no reconciling rows (`not_linked` / `insurers` `null`) and `totals` = that row (`collected` = collected from
  patients). Without one, the rows are every active provider of the organisation (a branch filter does not narrow the
  list — providers are not tied to a branch) and anyone with figures (`is_active: false` when they left); `visits` =
  completed encounters (of the branch when filtered); sorted by net billed, then name; `per_visit` rounded to the cent.
- **I13 (T020)** — revenue: `by_method.methods` always lists cash, card, bank transfer and other (zeros included) in that
  order; a stored legacy method with money (the enum's `insurance`) follows them, so the rows always add up to
  *Collected*. `previous` is always computed (every period has a comparison period) with the same branch / provider.
- **I14 (T020)** — by service: category rows are keyed `category:<id>` / `category:none` (`cat:` stays the contract's
  consultation key); a consultation line without a service on an invoice without a visit (a manual one) is a description
  row; service and category names are the current ones; `share` = `rate(amount, subtotal)` (`null` when the subtotal is
  ≤ 0); rows largest first, then by label.
- **I15 (T014, T020; R2)** — every aggregate filters an instant column with a one-day margin either side (so its index is
  usable) and then by the exact local day `((col AT TIME ZONE 'UTC') AT TIME ZONE tz)::date`; appointments, encounters
  and patients are scoped to the organisation through `branches.organization_id` (their own `organization_id` column is
  nullable and not set on older rows); patient payments follow their invoice's branch and attributed provider (a payment
  has no branch).
- **I16 (T015)** — `invoice.repository.lock` also returns the invoice's `branch_id`, so a payment, refund, issue, cancel
  or credit note clears that branch's dashboard once its transaction has committed; an insurer payment clears the
  payment's branch (the receiver's) and every allocated invoice's branch; `invalidatePatient(id, branch)` clears the
  branch's dashboard too (patient, encounter and treatment-plan writes); appointment writes clear it with the
  availability caches. Each is awaited after the commit; `invalidatePrefix` swallows a Redis failure.
- **I17 (T021)** — *My income* now selects billed invoices and collected payments through `attributedTo`; its `by_service`
  therefore lists plan lines too (by service, else by description — a plan invoice has no visit category).
- **I18 (T016)** — *Today at a glance*: a figure is a real link (React Router `Link` with a focus ring) only where the
  reader may open the target (`/billing/income` and `/billing/receivables` need Invoices Read); counts in the reader's
  digits; *New consultations / Follow-ups* is one tile with two numbers; *As of* + *Refresh* sit in the card's footer;
  the first request waits for the waiting list's first load (`reloadKey`, as 021's card) and later reloads follow it;
  `useReport` guards against late answers. The doctor's outstanding tile opens `/billing/income`.
- **I19 (T022)** — Revenue tab: a period row links to the cash summary only when grouped by day and the reader holds
  Payments Read (a week or month is not one day); `&branch_id=` is added when the report is filtered to a branch; the
  cash summary takes `?date=` only as a real calendar day and `?branch_id=` only as a UUID (else today / the user's
  branch). *By doctor* and *By service* load when first scrolled into view (`useFirstView`; at once without
  `IntersectionObserver`); the header's *Refresh* recomputes the answer and every section already loaded (sections
  register their refresh). Row labels come from `format.ts` `bucketLabel` (*3 Sept*, *6–12 Sept*, *Sept 2026*). The
  tables' *Download CSV* buttons are left to T038 (until T037 the server answers `format=csv` with the JSON).
- **I20 (T024)** — outstanding: the minimum is inclusive (outstanding ≥ `min_balance`); an open invoice without a due date
  (none since 022 sets one at issue) is aged *not yet due*; the age buckets are summed per due date in SQL and placed with
  the shared `ageBucket` (one rule, mirrored on the client); `last_payment_date` is the latest `payment` row (a refund is
  no payment) on the scope's invoices (the branch's when filtered — rule 12); the per-patient `credit_due` and the
  `credit_due` totals cover the whole scope whatever the minimum; ties are broken by the oldest due date (none last),
  then the patient number; the cache key carries the organisation's today (a debt changes bucket at midnight).
- **I21 (T028)** — appointments: *By doctor* lists every active provider (zeros) and anyone with appointments in the
  period (inactive marked), busiest first, as rule 6's by-doctor does — one row with a provider filter or the doctor's own
  scope; what is settled depends on the day, so the cache key carries the organisation's today; a settled appointment is
  *reminded* once whatever number of qualifying messages it has; reminder figures are `available` when the period ends on
  or after the local day the communication migration was applied (`_prisma_migrations.finished_at`, read once per
  process; the migration's own time `2026-10-08T10:00Z` when it cannot be read).
- **I22 (T028, T029)** — `reminders` also carries `since` (that local day, available or not), so the client can say
  *Reminder figures start on <date>* — an additive field, the rest of the contract unchanged.
- **I23 (T028)** — no-shows: `rebooked_by` is the latest-created appointment naming the no-show in `rebooked_from` (any
  status); the list is ordered by date, time, then appointment number (newest first); `repeat_patients` are ordered by
  `no_show_count`, then their latest no-show of the period, then the patient number, and `last_no_show_date` is that
  latest no-show within the period and the scope (branch, provider) — `no_show_count` stays the patient's stored total.
- **I24 (T031)** — patients: the doctor's `registrations` are the period's registrations booked with them in the period
  (R14's dashboard rule over the period); *converted* = a completed visit at any time up to now (after the period too); a
  trend row's *new* uses the row's dates clipped to the period; `share` is `null` when nobody registered. The report
  validators refuse a repeated query parameter (an array) with 422 instead of failing later with 500.
- **I25 (T025)** — Outstanding tab: the minimum lives in the tab (not the address — FR-031 lists the shared filters), an
  invalid amount is never sent (inline error), and a new branch or minimum starts again at page 1; `ReportTotals` items
  take `to` (the card becomes a link) for *Insurers owe* → `/billing/receivables` (Invoices Read); a credit due shows under
  the patient's name; an empty bucket shows "—"; `ReportFilters` renders no empty bar when it has no control (the
  accountant's Outstanding in a one-branch clinic). *Send payment reminder* → *Send* = 2 clicks; patient → *Billing* = 1.
- **I26 (T029)** — Appointments tab: *Rescheduled* (when some are not closed) and the *Not closed* row open
  `/appointments?view=list&date=<from>&to=<to>` — the Appointments page now reads `view=list` and `to` (AppointmentList
  `endDate`) and clears the address, as it does for `date`; *Rebook* reuses the appointment dialog's rebooking, extracted
  to `components/appointments/rebook.ts` `rebookingRequest` (the appointment is fetched for its patient, service, length,
  type and notes; the provider's next free time pre-picked) → Rebook → (another slot) → Book = 3 clicks at most; *Message*
  opens the send dialog (`general`, the appointment as related); the no-show list loads when first scrolled into view;
  *By doctor* is shown for `all` only and a name filters the page. The dashboard's *No-shows* tile now opens
  `/reports?tab=appointments&period=today#no-shows` and the tab scrolls to the list (US1 scenario 6: "opens the
  appointment report's no-show list" in one click).
- **I27 (T032)** — Patients tab: the trend table's total row is the period's totals (each patient once), with a note that
  rows count the patients seen in them; *Where patients come from* shows only when the answer carries `acquisition`.
- **I28 (T033, T035)** — the doctor's "another provider → 403" applies on the five routes that take a provider filter
  (revenue, by doctor, by service, appointments, no-shows); the dashboard, patients and outstanding have no `provider_id`
  parameter — the validators drop it and the doctor's answer stays their own (outstanding is refused anyway). On the
  page the doctor never sends the address's `provider_id` (`tabFilters` drops it for `summary`), so a hand-edited
  address shows their own figures, never another doctor's. T035 needed no code change: the role views were already as
  contracted; `Reports.scopes.test.tsx` pins them, the doctor's *My day at a glance* included.
- **I29 (T037)** — CSV columns as implemented: a period row's dates are the bucket's dates within the period; rates and
  shares in percent with two decimals (`61.63`, empty for "—"); names in the request language (the Arabic name when the
  person has one); phones are text, guarded like any text cell starting with `+` (as 024's segment export). By doctor:
  *Not linked* and *Insurance companies* rows only when present, the total row's collected column is *Collected* (so the
  column adds up). By service: no subtotal row (items + reconciling rows sum to net billed); a service without a category
  reads *Uncategorised*. Appointments `status`: the seven statuses, then *Rescheduled*, *Total*, *Settled*, *Not closed*
  and the two rates. Acquisition total row: registered and converted, share empty. Outstanding total row: invoices summed
  over the rows, outstanding and buckets of the whole list, credit due summed over the listed rows.
- **I30 (T037)** — list CSVs (the no-show list, outstanding) are computed directly with `take` = limit + 1 — not one page
  and not through the cache (a 10 000-row answer is not kept in Redis); every other table reuses the cached JSON answer
  (same scope, filters and `generated_at`). The limit is `csvLimits.maxRows` (= `CSV_MAX_ROWS`, mutable like
  `reportClock` so a test reaches it without 10 000 invoices); 422 `reports.too_many_rows` carries no field. The file is
  built before the `export` entry is recorded, so a refused download (403 / 422) records nothing. The outstanding file
  and its audit entry name the organisation's today as `<from>..<to>`. `RequestIo` gained `language` (`req.language`).
- **I31 (T037)** — `POST /report-events` `business_report`: field errors are 422 for this kind only (the other kinds keep
  400 — the route picks the status from `kind`); `patient_id` is optional (checked as a UUID when sent, ignored),
  `report` ∈ the four tabs is required, `format` must be `pdf`, `from` / `to` are optional real dates. The tab rule
  (`PRINTABLE_TABS_BY_SCOPE`) lives in `clinical-exchange.constants.ts` with `PRINTABLE_TABS`, which `report.constants.ts`
  now re-exports (nothing imports `report`). Without a period the description is `print outstanding report (pdf)`.
- **I32 (T034)** — finance dashboard: reloads every 60 s (it has no waiting list to follow) and on *Refresh*; its cards are
  `ReportTotals` cards (no comparison) linking to the revenue report on *Today* / *This month*, the outstanding report
  (`summary` holder: *My income*) and the receivables (Invoices Read); quick links *Reports*, *Cash summary* (Payments
  Read), *Invoices* and *Receivables* (Invoices Read). The welcome page's quick links are the sidebar items the user's
  grants open (`visibleSections`, the dashboard left out), with a sentence when there are none. The unused
  `dashboard.welcome` string became the `dashboard.welcome.*` namespace; `dashboard.placeholder_hint` was removed (the
  gallery shows `reports.empty`). Shared pieces: `useDashboardHeading`, `QuickLinks`.
- **I33 (T038)** — print: a tab hands the page a loader (`onPrintable`) once its answer is on screen; *Print* (disabled
  until then) records the event first, then the loader fetches what the screen loads lazily (by doctor, by service in
  services, the no-show list — answered from the server's cache) and a section that fails is left out rather than failing
  the print. Lists print their first 100 rows (`PRINT_LIST_ROWS`, the API's largest page) with a note that the CSV holds
  every row; the outstanding list with the tab's minimum. Details: the period (outstanding: *Balances as of* the
  generated time), the branch's name or *All branches*, the provider (the filter's name, or the doctor's own name), the
  generated time. `ReportTable` reverses the column order in Arabic, gives the label column double width and prints in
  a compact size from 8 columns. The PDF component is `BusinessReportDocument.tsx` and the blob builder
  `BusinessReport.tsx` (the fast-refresh lint rule); the pure section builder `businessReportData.ts` is tested without
  react-pdf. Every table of the four tabs has a *Download CSV* (1 click); *Print* is 1 click.
- **I34 (T039)** — §21 Reporting #16 was covered only at the cache-function level; `dashboard.test.ts` now also answers the
  dashboard and the revenue report with Redis reads and writes failing.
- **I35 (T040)** — `seed:report-demo` refuses unless `NODE_ENV=development` and refuses a database whose name ends in `_test`
  (amended 2026-11-06, DOC-02: the guard is not `NODE_ENV`; `server/scripts/seed-report-demo.ts:484-488` calls `assertNotProduction` (refuses `APP_ENV=production`, `server/src/shared/deployment.ts:49-53`) and `assertLocalDatabase` (refuses any database not on this machine, `deployment.ts:37-41`), and still refuses a `*_test` database. Against any local non-production database it creates the five demo users below with the well-known password `password123`)
  (the URL's `${VAR}` parts expanded); `--dry-run` writes nothing. The walk month (default) writes into *Main Clinic HQ*
  directly (no messages queued, no audit entries; stored totals and balances follow §12 rule 15), with demo users
  `sara.demo` / `omar.demo` (doctors), `accounts.demo`, `reception.demo`, `assistant.demo` `@clinic.com` (`password123`),
  and stops when `DEMO-0001` exists. Checked on a temporary database (created, migrated, seeded, checked, dropped):
  totals, shares and balances consistent, every status today, a balance in every age bucket. `--volume year` creates
  *Report Volume (025)* once and times the reports through `report.service` (no HTTP) on every run.
- **I36 (T040, SC-006)** — the volume run found the year patient report at 43.8 s: `seenRows` joined two CTEs, which carry
  no statistics, so the planner took each for one row and ran a 42-million-comparison nested loop (34.7 s even after
  `ANALYZE`). It now looks the first visit up per row (`CROSS JOIN LATERAL` on the `encounters (patient_id, …)` index):
  0.3 s. Timings after the fix (year, computed / cached): revenue 287 / 11 ms, by doctor 209 / 4, by service 242 / 10,
  appointments 325 / 7, patients 347 / 6, outstanding 54 / 6, dashboard of the 150-appointment day 105 / 4 — SC-006 and
  SC-001 met. EXPLAIN: a day or a month uses the T002 indexes (`payments_organization_id_payment_date_idx`,
  `invoices_organization_id_issued_at_idx`, `credit_notes_organization_id_created_at_idx` on a day,
  `patients_branch_id_registration_date_idx`, `appointments_rescheduled_from_idx`); a whole-organisation year seq-scans
  payments, invoices and credit notes (the right plan when the window holds nearly every row). The numbers go into
  `docs/status-report.md` with the 025 section (T043).
- **I37 (T041, found by T040's volume run)** — a new visit is dated by the **organisation's local day** (`encounter.service.ts`
  `visitDay`, the §5 time zone), no longer the UTC day: between 00:00 and 03:00 in Riyadh a visit was dated the day before,
  so the reports (and `last_visit_date`, segments) counted it on the wrong day, and it disagreed with its own walk-in
  appointment (`nowInZone`) and with the visit-category rule (already local). `tests/encounters/create.test.ts` now expects
  the local day and the walk-in appointment's date; the encounter suite was re-run at 00:5x Riyadh time (the window where
  the two differ) and passes.
- **I38 (T042, browser walk)** — two layout fixes from the walk (Brave, EN + AR, built server + `vite preview`, the demo
  month from `npm run seed:report-demo`): (1) the report tables' *Actions* / reminders header cells hold only an
  `sr-only` label, which is absolutely positioned; with no positioned ancestor before `<main>` it escaped the table's
  horizontal scroller and gave the whole page a 43 px horizontal scroll in Arabic — those `TableHeaderCell`s are now
  `relative` (the kit `Toggle` uses the same fix; `PatientDocumentsSection` (012) has the same pattern and is left as
  is, noted in the status report); (2) LTR cells (dates, phones, patient numbers) in the Outstanding and Appointments
  tables are `whitespace-nowrap`, so `2026-07-26` no longer breaks at a hyphen in the Arabic table. Walk results: the
  Owner's home page shows *Today at a glance* equal to `GET /reports/dashboard` (8 appointments, 1 waiting, 1 in chair,
  revenue SAR 796.00 of which 750.00 insurers, outstanding 29 750.25, insurers owe 25 938.50); *Today's revenue* →
  Revenue · Today (1 click), *This month* → chart + day table, *Patients* tab (seen 38 = new 6 + returning 32), Arabic
  *Outstanding* with Arabic-Indic digits and age buckets; the accountant's home is the finance dashboard; the doctor
  (Sara) sees Revenue / Patients / Appointments only and `?tab=outstanding` opens Revenue. API: accountant 403 on
  appointments, receptionist 403 on revenue and dashboard, doctor 403 on outstanding and on another doctor's
  `provider_id`, a 400-day range refused on `to`. Not walked: printing and downloading in the browser (they would save
  files on the owner's machine; covered by `Reports.print.test.tsx`, `CsvButton.test.tsx` and
  `tests/reports/csv-export.test.ts`) and the live two-browser update (covered by the invalidation tests).
