# Feature Specification: Patient Segmentation and Marketing Consent

**Feature Branch**: `024-segmentation-consent`

**Created**: 2026-10-08

**Status**: Draft

**Input**: User description: "Patient segmentation and marketing consent — implements Spec §14 Module 10 (MarketingConsent and SavedSegment entities; segmentation filter JSON schema and supported fields/operators; business rules 1–6; consent and segment endpoints including preview, export to CSV and bulk send); covers phases.md Phase 5 "Marketing consent management" and "Patient segmentation engine". Marketing campaigns may only target patients with marketing_opt_in = true. The consent record and its endpoints already exist (feature 023); this feature adds saved segments, the filter engine, preview, CSV export, bulk (campaign) sends through the 023 message pipeline, and the marketing-consent management UI pieces still missing." (Full prompt in `specs/README.md` § 024.)

**Source**: MVP Phase 5 (Communication & Reports) — the next roadmap item after 023 (owner, 2026-10-08: "finish the
whole project without stopping"). The clinic can now message one patient at a time and remind patients
automatically, but it cannot answer the questions a practice owner asks every month — *who has not been back for six
months? who still owes money? whose birthday is this month? who agreed to hear about our offers?* — nor send those
patients one message. Today the owner exports nothing, copies names by hand into a phone, and has no record of who
agreed to receive offers. §22 lists "Segmentation: filter patients, save segments, export" as an MVP acceptance
criterion.

**Spec sections implemented**:
- §14 Module 10: SavedSegment; the segmentation filter schema; the supported fields and operators; rules 1–6
  (marketing off by default, service messages on channel opt-ins, campaigns only to `marketing_opt_in = true`,
  segments re-evaluated on demand, CSV export, bulk messaging); the segment endpoints (preview, save, list, detail,
  update, delete, export, send-message). MarketingConsent and its two endpoints were delivered by 023 (v1.18); this
  feature adds how and when marketing consent was given and the patient's own opt-out. Amended (v1.19) for campaigns,
  new filter fields, the marketing window, the daily limit and the opt-out line.
- §13: the `marketing` template type and campaign messages through 023's message pipeline (render, queue, send
  worker, consent at sending time, history, WhatsApp webhook).
- §17: exports, campaign creation and cancellation, segment writes and consent changes audited. §18: Campaign states.
  §19: segmentation tables and indexes. §20: Segmentation rows (existing) and notes. §21: new Segmentation edge cases.

**phases.md items covered**: Phase 5 — *Marketing consent management* (completes the ⚠ partial item: 023 delivered
the record; this feature adds consent capture at registration, consent method and proof, campaigns that honour it,
and the patient's own opt-out) and *Patient segmentation engine*.

**MVP spec amendment (v1.19, to be applied before planning — constitution I)**: §14 *Segmentation Amendment* —
SavedSegment fields, filter fields and operators, `Campaign` and `CampaignRecipient`, MarketingConsent method fields,
the Organization marketing window (in §14's field changes), rules 7–21, endpoints; §13 `marketing` template type and
Message `campaign_id`; §17 rule 6; §18 Campaign states; §19 indexes; §20 notes; §21 Segmentation edge cases #1–#14;
App. B campaign settings.

**Builds on**: 023 communication center (consent record, templates, `queueAutomatic`-style rendering, send worker
with retries, rate limits, WhatsApp webhook, notifications, send window), 022 patient balance (§12 rule 24), 021
patient search fields (nationality, cities, tags) and hub, 013 canonical phone numbers, 011 treatment plans, 007
appointments, 004 audit log.

**Out of scope**:
- Recurring or triggered campaigns ("every month to whoever is due"), drip sequences, funnels, A/B tests — §23
  *Advanced Marketing* (automation engine). A saved segment can be sent again by hand.
- Channel fallback inside one campaign (WhatsApp, else SMS) — §23 *omnichannel*; a second campaign on another channel
  covers the rest.
- Link and click tracking, open rates beyond WhatsApp's read receipts, message cost estimates.
- Unsubscribe links in e-mails and SMS "STOP" replies (they need a public patient page or a gateway-specific callback);
  the opt-out line tells the patient how to stop, and staff record it.
- Importing consent lists, nested condition groups (AND inside OR), segments private to one user.
- Automatic Ramadan shift of the marketing window (the clinic changes the window for the month).
- Loyalty, referral programmes, AI marketing (§23).

## Decisions taken for the owner (no clarification session — owner asked not to stop, 2026-10-08)

Each is the default a clinic CRM of this kind uses (dental marketing tools such as recall lists and patient
reactivation campaigns, and the Saudi rules for promotional messages: consent before sending, an easy way to stop,
stop within 24 hours, at most one promotional message a day, promotional hours 09:00–22:00, an "-AD" sender name for
promotional SMS, and a kept record of consent). The owner can change any of them at the quickstart walk.

- **D1 — Segments are organisation-wide and live.** A segment is a saved set of conditions, evaluated again every
  time it is opened, previewed, exported or sent (§14 rule 4). Only **active** patients ever match — inactive and
  deceased patients are never in a segment. A *Branch* condition narrows a segment to some branches.
- **D2 — Filter fields.** The MVP's eleven (gender, age, city, country, tags, referral source, registration date, last
  visit date, total visits, outstanding balance, marketing consent) plus six that clinics use most: birth month,
  nationality, preferred language, branch, *has an upcoming appointment*, *has an open treatment plan*. Date fields
  also accept "more than N days ago" and "within the last N days", so a saved "no visit for 6 months" stays true next
  month; age also accepts *between*; "no visit yet" is *last visit date is empty* (true / false). One level of up to
  20 conditions joined by **all** (AND) or **any** (OR).
- **D3 — What the fields mean.** Age = full years today in the clinic's time zone (a patient without a date of birth
  matches no age or birth-month condition); total visits = completed visits; outstanding balance = what the patient
  owes (§12 rule 24 *outstanding*); last visit date = the patient's last completed visit (§7 rule 5); city, country
  and tags are compared ignoring capitals and surrounding spaces; *tags contains X* = the patient has tag X; an open
  treatment plan = presented, accepted or in progress; an upcoming appointment = scheduled or confirmed from now on.
- **D4 — Saved segments.** A name (unique in the organisation, capitals ignored), an optional description, the
  conditions, the last count and when it was counted. Deleting a segment hides it but keeps it for the campaigns that
  used it. Editing a segment never changes a campaign already created from it.
- **D5 — Who.** Segmentation Read (Owner, Admin) lists, previews, opens and exports segments and campaigns;
  Segmentation Write saves, edits and deletes them; sending or cancelling a campaign needs Segmentation Write **and**
  Messages Send. No new permission rows.
- **D6 — Export.** A spreadsheet file (CSV that opens in Excel with Arabic intact) of the segment's patients with fixed
  columns (number; first, middle and last names in English and Arabic; gender, age, date of birth; phone, WhatsApp
  number, e-mail; city, country, nationality, language; tags, referral source; registration and last visit dates,
  total visits, outstanding balance; the four consent choices — 27 columns), headers in
  the user's language; cells that would run as spreadsheet formulas are neutralised; at most 50 000 rows; an option
  *only patients who agreed to marketing*. Every export is audited (who, when, how many rows); the file is not kept.
- **D7 — A campaign is one send of one segment on one channel** (WhatsApp, SMS or e-mail). Its text is written per
  language: Arabic and/or English — a marketing template or the user's own text, plus a custom message; each patient
  gets their preferred language, else the other. The campaign keeps a copy of the text and of the segment's conditions
  when it is created: what was previewed is what is sent.
- **D8 — Who receives it (§14 rule 3).** A patient receives a campaign only with marketing consent **and** consent for
  the campaign's channel **and** a usable number or e-mail — checked when the campaign starts, when each message is
  created and again when it is sent (023 rule 13). Everyone else is excluded and counted by reason; they get no
  message and nothing is added to their history.
- **D9 — Marketing templates.** A new template type *Marketing* (seeded in Arabic and English for each channel with the
  custom message). Marketing templates are used only by campaigns: the one-patient send dialog does not offer them and
  a one-patient send of one is refused — so every marketing message passes the consent, daily-limit, window and
  opt-out-line rules. Campaign text may use only the common placeholders (patient name and first name, clinic, branch,
  branch phone, custom message).
- **D10 — Opt-out line.** Every campaign message whose text the clinic wrote ends with a short line in its language
  telling the patient how to stop (WhatsApp: "reply STOP"; SMS and e-mail: "call or WhatsApp {branch phone}"). An
  approved WhatsApp marketing template is sent as approved — it carries WhatsApp's own *Stop promotions* button.
- **D11 — Patients can stop by WhatsApp.** A WhatsApp reply of *STOP* or *إيقاف* (or the template's *Stop promotions*
  button) switches the patient's marketing consent off at once, recorded as *patient reply* with the time, for every
  patient with that number. No answer is sent back (two-way chat stays out of scope).
- **D12 — Frequency and timing.** At most **one marketing message per patient per day**; a patient receives a campaign
  only once; campaign messages are released only inside a **marketing window** (a new clinic setting, default
  09:00–21:00, inside the Saudi promotional hours) and at most **60 a minute** per clinic (an installation setting), so
  reminders and payment messages are never held up and providers' limits are respected. A patient who already got a
  marketing message that day is excluded from the second campaign, not delayed.
- **D13 — Send now or later.** A campaign starts at the next minute inside the marketing window, or at a chosen time up
  to 30 days ahead. A scheduled or sending campaign can be cancelled: messages not yet sent are skipped.
- **D14 — Size.** At most 10 000 **eligible** patients (the ones a campaign sends to) in one campaign — excluded
  patients do not count (refused when created; a campaign that grows past it by its start is cancelled with that
  reason). A campaign with no eligible patient is refused.
- **D15 — Tracking.** A campaign shows its state (scheduled, sending, completed, cancelled), how many patients matched,
  how many were excluded and why, and how many messages are queued, sent, delivered, read, failed or skipped, with the
  list of recipients. Campaign messages appear in each patient's message history labelled with the campaign. Its
  creator gets **one** notification when it finishes (not one per failed message).
- **D16 — Recording consent properly.** Registering a patient asks for the four choices (WhatsApp, SMS, e-mail on;
  marketing off until ticked). Switching marketing on records how the patient agreed — *in person* (default), *by
  phone* or *signed form*; the patient's file shows when and how marketing consent was given or withdrawn and by whom
  (the record a regulator asks for).
- **D17 — Promotional SMS sender.** Campaign SMS go out under a separate sender name when the installation sets one
  (Saudi promotional senders carry "-AD"); otherwise the normal sender.
- **D18 — Campaign messages are the clinic's, not a person's chat.** They are sent in the campaign creator's name but do
  not count toward the one-patient send limits of 023 (30 a minute per user, 10 a day per patient); creating,
  cancelling and exporting are audited — the individual messages are recorded in the message history, as 023's
  automatic messages are.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Find the patients that match (Priority: P1)

The owner opens *Segments*, presses *New segment* and adds conditions — for example *last visit more than 180 days
ago*, *has no upcoming appointment*, *agreed to marketing* — choosing **all** or **any**. As each condition changes
the page shows how many patients match, how many of them may receive marketing on each channel, and the first twenty
of them. Ready-made starts (*Recall due*, *Owes money*, *Birthdays this month*, *Agreed to marketing*) fill the
conditions in one click.

**Why this priority**: §14 segmentation engine and phases.md "Patient segmentation engine"; every other story works on
the patients a segment finds.

**Independent Test**: with seeded patients, build *gender = female* and *age > 30* and *last visit before 1 March
2026*; the count and the sample equal the patients a direct check of the records gives; switch to **any** and the
count grows accordingly.

**Acceptance Scenarios**:

1. **Given** patients with and without visits, **When** the owner adds *last visit date is empty = true*, **Then**
   only patients who never completed a visit are counted.
2. **Given** a patient tagged "VIP", **When** the condition is *tags contains vip*, **Then** the patient matches
   (capitals ignored); *tags does not contain vip* excludes them.
3. **Given** a patient owing 250 on one invoice and 0 on another, **When** the condition is *outstanding balance >
   200*, **Then** the patient matches; a fully paid patient does not.
4. **Given** an inactive or deceased patient who meets every condition, **Then** they are never counted.
5. **Given** a condition with a wrong value (age "abc", an operator the field does not take, an empty list), **Then**
   the preview is refused naming the condition and the reason, and nothing is counted.
6. **Given** a user without Segmentation Read (doctor, receptionist), **Then** there is no *Segments* entry and the
   server refuses a preview.

---

### User Story 2 - Save and reuse segments (Priority: P1)

The owner names the segment ("Recall due — 6 months"), adds a description and saves it. The *Segments* list shows
every saved segment with its conditions in words, its last count and when it was counted, and who created it.
Opening one counts it again and lists its patients page by page; it can be edited, renamed or deleted.

**Why this priority**: §14 SavedSegment and rule 4; a clinic sends the same lists every month.

**Independent Test**: save a segment, register a new patient who matches, reopen the segment — the count includes the
new patient; edit a condition and save — the list shows the new count.

**Acceptance Scenarios**:

1. **Given** a saved segment, **When** it is opened, **Then** its conditions are evaluated now (not the stored count)
   and the stored count and time are refreshed.
2. **Given** a segment named "Recall due", **When** another is saved as "recall due", **Then** it is refused as a
   name already used.
3. **Given** a segment used by a campaign, **When** it is deleted, **Then** it leaves the list and the campaign still
   shows the conditions it was sent with.
4. **Given** an administrator, **Then** they see and edit the segments every Owner or Admin of the organisation saved.

---

### User Story 3 - Export a segment (Priority: P1)

From a saved segment the owner presses *Export* and receives a spreadsheet of its patients — names in both languages,
phone numbers, e-mail, city, last visit, balance and consent choices — to plan calls or hand to the marketing agency.
They can limit it to the patients who agreed to marketing.

**Why this priority**: §14 rule 5 and §22 "Segmentation: … export".

**Independent Test**: export a segment of 3 patients, open the file in Excel — 3 rows, Arabic names readable, headers in
the user's language; the audit log shows the export with its row count.

**Acceptance Scenarios**:

1. **Given** a segment of 1 200 patients, **When** it is exported, **Then** the file has 1 200 rows in patient-number
   order with the fixed columns (D6).
2. **Given** *only patients who agreed to marketing*, **Then** only those rows are in the file.
3. **Given** a patient whose name begins with "=", **Then** the cell is written so the spreadsheet does not run it as a
   formula.
4. **Given** a segment of more than 50 000 patients, **Then** the export is refused with a request to narrow it.
5. **Given** any export, **Then** an audit entry records who exported which segment, when, the number of rows and the
   option used.

---

### User Story 4 - Send a campaign to a segment (Priority: P1) 🎯

From a saved segment the owner presses *Send campaign*. The dialog shows the audience — how many patients match, how
many will receive it on the chosen channel, and how many are excluded and why (no marketing consent, channel opted
out, no number or e-mail, already received a marketing message today). WhatsApp is pre-selected; the default
marketing templates in Arabic and English are pre-selected; the owner types the offer, sees the Arabic and English
texts as patients will get them (with the opt-out line), chooses *Send now* or a time, and presses *Send to 342
patients*. Messages go out through the clinic's channels, a few per second, inside the marketing window.

**Why this priority**: §14 rule 6 and rule 3; the reason a clinic segments patients.

**Independent Test**: with the log providers, a segment of 5 patients of whom 3 agreed to marketing (one of them opted
out of WhatsApp): send a WhatsApp campaign now — 2 messages are created and sent, 3 patients are excluded (2 no
marketing consent, 1 WhatsApp opted out); the 2 patients' histories show the message labelled with the campaign.

**Acceptance Scenarios**:

1. **Given** a patient without marketing consent, **Then** they never receive a campaign message, whatever the
   segment's conditions (§14 rule 3).
2. **Given** a patient who withdraws marketing consent after the campaign was created, **When** their message's turn
   comes (or it is already queued), **Then** it is not sent (skipped at sending time).
3. **Given** two campaigns on the same day that both include a patient, **Then** the patient receives only the first
   (one marketing message a day); the second counts them as *already contacted today*.
4. **Given** a campaign sent at 21:30 with the marketing window 09:00–21:00, **Then** nothing is sent until 09:00 the
   next day; a campaign of 3 000 recipients is released at most 60 a minute and reminders due meanwhile are sent on
   time.
5. **Given** the WhatsApp channel is not set up on the server, **Then** WhatsApp cannot be chosen and a campaign on it
   is refused.
6. **Given** a template whose Arabic text uses `{{invoice_amount}}`, **Then** it cannot be used — campaign text may use
   only the common placeholders.
7. **Given** a segment with no patient who may receive the campaign, **Then** *Send* is disabled and the server refuses
   it.
8. **Given** a receptionist (Messages Send but no Segmentation Write), **Then** they cannot send a campaign; and a
   one-patient send with a marketing template is refused.

---

### User Story 5 - Follow and stop a campaign (Priority: P2)

The *Campaigns* page lists every campaign with its state, segment, channel, when it was scheduled, started and
finished, and its numbers. Opening one shows the counts by status and by reason excluded, and the recipients with the
state of their message. A scheduled or sending campaign can be cancelled; when a campaign finishes its creator is
notified once with the totals.

**Why this priority**: D15; the owner needs to know the offer went out and to stop a mistake.

**Independent Test**: schedule a campaign for tomorrow 10:00, cancel it — nothing is sent; send one now to 4 patients,
fail one number — the campaign shows 3 sent, 1 failed, and its creator gets one notification when it completes.

**Acceptance Scenarios**:

1. **Given** a sending campaign, **When** it is cancelled, **Then** recipients not yet released get no message, queued
   messages are skipped as *campaign cancelled*, messages already sent stay sent.
2. **Given** a completed or cancelled campaign, **Then** it cannot be cancelled again.
3. **Given** a campaign's messages, **Then** a failed one does not send its creator a notification of its own; the
   completion notification gives the totals.
4. **Given** the detail page, **Then** the counts equal the recipient list grouped by state.

---

### User Story 6 - Record marketing consent properly (Priority: P2)

At registration the receptionist sees the patient's communication choices — WhatsApp, SMS and e-mail on, marketing
off — and ticks marketing only when the patient agrees. On the patient's file, switching marketing on asks how the
patient agreed (in person by default, by phone, or a signed form); the card shows when and how marketing consent was
given or withdrawn and by whom, or that the patient stopped it by WhatsApp.

**Why this priority**: §14 rules 1–2 and the Saudi requirement to keep a record of consent; completes phases.md
"Marketing consent management".

**Independent Test**: register a patient with marketing ticked — the file shows marketing on, *in person*, today, by
the receptionist; the audit log has the consent change.

**Acceptance Scenarios**:

1. **Given** a new patient registered without touching the choices, **Then** marketing is off and the service channels
   are on (no consent record is needed for the defaults).
2. **Given** marketing switched on by phone, **Then** the file shows "Agreed by phone on <date> — <user>"; switching it
   off shows "Withdrawn on <date> — <user>".
3. **Given** a user without Patients Update, **Then** the choices are shown read-only.

---

### User Story 7 - Patients stop marketing themselves (Priority: P3)

Every campaign message the clinic writes ends with how to stop. A patient who replies *STOP* or *إيقاف* on WhatsApp, or
taps the template's *Stop promotions* button, stops receiving marketing at once; staff see on the file that the
patient withdrew by WhatsApp reply.

**Why this priority**: D10–D11; an easy way to stop is required for promotional messages, but staff can record a
withdrawal by hand meanwhile.

**Independent Test**: send a campaign, post a signed WhatsApp reply "STOP" from the patient's number to the webhook —
the patient's marketing consent is off with source *patient reply*; their next campaign excludes them.

**Acceptance Scenarios**:

1. **Given** a reply "stop", " STOP ", "إيقاف" or "ايقاف", **Then** marketing consent is switched off; a reply
   "cancel my appointment" changes nothing.
2. **Given** two patients sharing the number, **Then** both are switched off.
3. **Given** an unsigned or wrongly signed reply, **Then** it is refused and nothing changes (023 rule 22).
4. **Given** a campaign message on SMS, **Then** its text ends with the branch phone to call to stop.

### Edge Cases

- No patient matches → count 0, empty sample, *Export* gives a header-only file, *Send campaign* disabled.
- A patient without a date of birth → never matches age or birth-month conditions; without a city → never matches a
  city condition (*city in [...]* included).
- *Birthdays this month* uses the clinic's time zone; 29 February birthdays count in February.
- Dates: *last visit before 2026-03-01* compares the local day; *more than 180 days ago* is counted from today in the
  clinic's time zone.
- A branch named in a condition is later closed → the condition still filters by it; patients of that branch who are
  active still match.
- A patient's consent changes between the preview and the start → the start's check wins; again at creation of the
  message and at sending (023 §21 #7).
- The patient's number or e-mail changes after their message was queued → the message keeps the recipient it was
  written for (023).
- A template edited or deactivated after the campaign was created → the campaign sends the text it copied.
- The segment is edited or deleted after the campaign was created → the campaign uses the conditions it copied.
- The channel's provider is removed from the server before a scheduled campaign starts → the campaign is cancelled
  with that reason and its creator notified.
- A campaign still sending when the window closes → it continues at the next window opening; patients already sent
  are not sent again.
- Two scheduler runs at once → each patient's campaign message is created once (one per campaign, one marketing
  message per patient per day — enforced by the database).
- The value a placeholder needs is missing (no branch phone) → written as empty text, as for automatic messages; the
  preview warns.
- A WhatsApp text campaign outside WhatsApp's 24-hour conversation window may be refused by WhatsApp → the dialog warns
  that marketing on WhatsApp should use an approved template; refused messages show as failed with WhatsApp's reason.
- Export of more than 50 000 rows → refused; campaign of more than 10 000 eligible patients → refused.
- A campaign message failed or was skipped → it cannot be resent from the history (that would bypass the marketing
  rules); the owner sends a new campaign.
- A patient deactivated after the campaign started → skipped at sending time (023).
- Ramadan promotional hours → the clinic changes the marketing window for the month.

## Requirements *(mandatory)*

### Functional Requirements

**Filter engine (§14 filter schema, D1–D3)**

- **FR-001**: The system MUST evaluate a filter of 0–20 conditions joined by AND or OR against the active patients of
  the caller's organisation and return the number of matching patients.
- **FR-002**: The system MUST support the fields and operators of the MVP table plus D2's additions: gender (eq),
  age (eq, gt, lt, gte, lte, between), birth month (eq, in), city (eq, in), country (eq, in), nationality (eq, in),
  preferred language (eq), branch (eq, in), tags (contains, not_contains), referral source (eq, in), registration date
  (gt, lt, between, more_than_days_ago, within_days), last visit date (gt, lt, between, is_null, more_than_days_ago,
  within_days), total visits (eq, gt, lt, gte, lte), outstanding balance (eq, gt, lt, gte, lte), marketing consent (eq),
  has upcoming appointment (eq), has open treatment plan (eq), with the meanings of D3.
- **FR-003**: A filter with an unknown field, an operator the field does not take, a value of the wrong type or out of
  range (age 0–150, birth month 1–12, days 1–3 650, amounts ≥ 0, lists of 1–50 values, *between* with from ≤ to) MUST
  be refused naming the condition and the reason.
- **FR-004**: A preview MUST return the count, how many of the matched patients may receive marketing on each channel
  (marketing consent, channel consent, usable recipient — D8), and the first 20 patients (number, names, gender, age,
  phone, city, last visit, marketing consent) — without saving anything.
- **FR-005**: The segment builder MUST offer the known values of the organisation for city, country, nationality, tags,
  referral source and branch to pick from, and ready-made starts (*Recall due*, *Owes money*, *Birthdays this month*,
  *Agreed to marketing*).

**Saved segments (§14 SavedSegment, rule 4, D4)**

- **FR-006**: Segmentation Write holders MUST be able to save a segment (name 1–120 characters, unique in the
  organisation ignoring capitals; description up to 500; the filter), edit it and delete it; deleting hides it and
  keeps it for its campaigns.
- **FR-007**: Segmentation Read holders MUST be able to list the organisation's segments (name, description, the
  conditions in words, last count and time counted, created by and when) and open one, which evaluates it now,
  refreshes the stored count, and lists its patients page by page.

**Export (§14 rule 5, D6)**

- **FR-008**: Segmentation Read holders MUST be able to export a saved segment as a CSV file with the D6 columns and
  headers in the request language, optionally only the patients with marketing consent, at most 50 000 rows, cells
  starting with `=`, `+`, `-`, `@`, tab or carriage return neutralised, readable in Excel with Arabic text.
- **FR-009**: Every export MUST be audited (action *export*, the segment, the row count, the option); the file is not
  stored on the server.

**Campaigns (§14 rules 3 and 6, D7–D15)**

- **FR-010**: Holders of Segmentation Write and Messages Send MUST be able to create a campaign from a saved segment:
  a name (default: the segment's name and the date), one channel whose provider is set up, content in Arabic and/or
  English (an active marketing template of that channel and language, or the user's own text and, for e-mail, a
  subject; an optional custom message), and *now* or a start time up to 30 days ahead.
- **FR-011**: Before creating, a dry run MUST show the audience (matched, eligible, excluded by reason) and each
  language's text rendered for a sample patient with the opt-out line, its length and the channel's limit, and any
  placeholder that would be empty.
- **FR-012**: A campaign MUST keep a copy of the segment's conditions and of the content (template subject, body and
  approved WhatsApp template name) when it is created; later edits to the segment or the templates do not change it.
- **FR-013**: Campaign content MUST use only the common placeholders; a template of another type, inactive, or on
  another channel MUST be refused; free text MUST fit the channel's limit with the opt-out line.
- **FR-014**: At its start time (inside the marketing window) the campaign MUST evaluate its conditions, record each
  matched patient as a recipient — eligible ones to be sent, the others excluded with the reason (no marketing
  consent, channel opted out, no usable recipient) — and be refused/cancelled when more than 10 000 are eligible or
  none is (D14).
- **FR-015**: Eligible recipients MUST be released as messages at most 60 a minute per organisation (configurable for
  the installation), only inside the marketing window; at release each recipient's consent and recipient are checked
  again; a patient who already received a marketing message that day is excluded as *already contacted today*.
- **FR-016**: Each released recipient MUST become one message through the 023 pipeline: rendered in the patient's
  preferred language (else the other), ending with the opt-out line (D10) unless sent as an approved WhatsApp
  template, queued, sent by the worker with 023's retries, linked to the campaign, recorded in the patient's history.
- **FR-017**: The database MUST guarantee one message per patient per campaign and one marketing message per patient
  per local day, so two schedulers or a restart can never send twice (D12).
- **FR-018**: The send worker MUST skip a campaign message at sending time when the patient no longer has marketing
  consent or channel consent, is no longer active, or the campaign was cancelled.
- **FR-019**: A campaign's state MUST follow scheduled → sending → completed, scheduled → cancelled, sending → cancelled;
  completed when every recipient is released or excluded. Holders of Segmentation Write and Messages Send MUST be able
  to cancel a scheduled or sending campaign.
- **FR-020**: Segmentation Read holders MUST be able to list campaigns (state, segment, channel, creator, scheduled /
  started / completed times, totals) and open one (counts by message state and by exclusion reason, recipients paged
  and filterable by state).
- **FR-021**: When a campaign completes or is cancelled by the system, its creator MUST receive one notification with the
  totals and a link; individual campaign messages that fail MUST NOT notify anyone.
- **FR-022**: Campaign messages MUST NOT count toward the one-patient send limits (023 rule 19) and MUST appear in the
  patient's message history and the branch message log labelled as marketing with the campaign's name.
- **FR-033**: A campaign message MUST NOT be resendable (023 *Resend* refuses it and the history offers no *Resend* on
  it): a resend would bypass the marketing consent, daily-limit, window and cancel rules; a new campaign is sent
  instead.

**Marketing templates and settings (§13 amended, D9, D12, D17)**

- **FR-023**: Templates MUST gain the *Marketing* type (common placeholders only); every organisation MUST start with
  active default Marketing templates in Arabic and English for WhatsApp, SMS and e-mail (insert-only seeding).
- **FR-024**: The one-patient send MUST NOT offer and MUST refuse a Marketing template.
- **FR-025**: Message Templates Write holders MUST be able to set the marketing window (HH:mm–HH:mm, start before end,
  default 09:00–21:00) on the communication settings page.
- **FR-026**: Campaign SMS MUST use the installation's promotional sender name when one is set (D17).

**Consent management (§14 rules 1–2, D16, D11)**

- **FR-027**: Patient registration MUST show the four consent choices with their defaults and record them for the new
  patient when the user changes any of them.
- **FR-028**: The consent record MUST keep how marketing consent was last given or withdrawn (in person, phone, signed
  form, patient reply) and when; switching marketing on requires a method (default in person); the patient's file
  shows the marketing state with date, method and user.
- **FR-029**: A signed WhatsApp reply that is exactly a stop word (STOP, إيقاف, ايقاف — capitals, spaces and Arabic
  letter forms ignored) or the *Stop promotions* button MUST switch marketing consent off for every patient whose
  WhatsApp number (or phone, when no WhatsApp number) is that number, with method *patient reply*, within one minute.

**Permissions, audit, i18n**

- **FR-030**: Every new route MUST be guarded per §20: Segmentation Read (preview, list, detail, export, campaign lists
  and detail), Segmentation Write (save, edit, delete), Segmentation Write + Messages Send (campaign dry run, create,
  cancel); consent per 023 (Patients Read / Update).
- **FR-031**: Segment create/update/delete, exports, campaign create/cancel and consent changes by staff MUST be
  audited;
  a consent change from a patient's reply MUST be recorded on the consent record with its source and time; campaign
  messages are recorded in the message history (D18).
- **FR-032**: Every string MUST exist in English and Arabic, including the condition descriptions, exclusion reasons,
  export headers and the opt-out lines.

### Key Entities *(include if feature involves data)*

- **Saved segment** (organisation): name, description, conditions and their logic, last count and when, created by,
  deleted mark.
- **Campaign** (organisation): name, the segment and a copy of its conditions, channel, content per language (copied
  template or own text, subject, custom message, approved WhatsApp template name), start time, state, start / finish /
  cancel times and who cancelled, totals (matched, eligible, excluded by reason), created by.
- **Campaign recipient** (campaign, patient): state (pending, released, excluded), exclusion reason, its message.
- **Message** (023, extended): the campaign it belongs to; the *Marketing* template type.
- **Marketing consent** (023, extended): how and when marketing consent was last given or withdrawn.
- **Organisation settings** (extended): the marketing window.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An owner builds a three-condition segment and sees its count in under 1 minute; the count and sample appear
  within 2 seconds of the last change for an organisation of 20 000 patients.
- **SC-002**: 0 campaign messages reach a patient who does not have marketing consent and channel consent at the moment
  of sending.
- **SC-003**: No patient receives more than one marketing message in a day or the same campaign twice, even with two
  schedulers running.
- **SC-004**: From a saved segment, a campaign is sent in at most 3 clicks plus typing the offer (*Send campaign* →
  *Send to N patients*, defaults pre-selected).
- **SC-005**: An export of 10 000 patients is ready within 10 seconds and opens in Excel with Arabic names intact.
- **SC-006**: While a 5 000-recipient campaign is sending, appointment reminders are still sent within 5 minutes of
  their due time (023 SC-003 keeps holding).
- **SC-007**: A WhatsApp *STOP* reply takes effect for every message not yet sent within 1 minute (the rule allows 24
  hours).
- **SC-008**: For the same moment, the preview's count, the export's rows and the campaign's matched recipients are the
  same number.
- **SC-009**: Every export, campaign creation and cancellation, segment change and staff consent change appears in the
  audit log with who and when; every §21 Segmentation edge case has an automated test.

## Assumptions

- Owners and Admins run marketing; front-desk staff record consent but do not send campaigns.
- The clinic's market is Saudi Arabia (promotional rules as in D10–D12, D17); the window and rate are settings so
  another market can adjust them.
- Patient numbers and e-mails are the ones 023 uses (canonical international phone form, branch country's dialling
  code).
- A clinic has up to about 20 000 active patients; campaigns of up to 10 000 eligible patients.
- One WhatsApp sender number per installation (023): a stop reply is matched across the installation's patients.
- Development and tests use the log and memory channel drivers (023); no real provider is called.
