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

## Decisions made during implementation

- **I1 (T002)** — migration folder `20261008130000_segmentation`: after `20261008120000_tenant_numbering` (the
  tenant-isolation hotfix merged into master before implementation started), so the history stays ordered; generated
  with `prisma migrate diff --from-url <dev DB>` (no drift) + the hand-written partial UNIQUEs and CHECKs, applied with
  `migrate deploy` (`migrate dev` refuses in the non-interactive shell). Timestamps are `TIMESTAMP(3)` like every other
  table of the schema (data-model.md says `timestamptz`; the project convention wins).
- **I2 (T001)** — `CAMPAIGN_RATE_PER_MINUTE` accepts only a whole number written in digits (`2.5`, `fast`, `0`, `601`
  fail at start-up); `SMS_MARKETING_SENDER` is trimmed and fails fast above 20 characters.
- **I3 (T003)** — `validateFilter`: `logic` is trimmed and case-insensitive (`' or '` → `OR`) and defaults to `AND` when
  absent or `null`; absent / `null` `conditions` = `[]`; field and operator names are exact (no trimming or case folding);
  enum values are exact after trimming (`'Male'` refused); numbers must be JSON numbers (`'30'` refused — the client sends
  numbers); dates are trimmed, real calendar days, from 1900; nationality must be on the shared ISO list
  (`shared/countries.ts`, the one the patient form uses), upper-cased; branch ids lower-cased; money ≤ 9 999 999 999.99
  (`Decimal(12,2)`) with at most two decimals read from the number's shortest decimal form (exact at any magnitude);
  `total_visits` ≤ 1 000 000 (a sane bound the amendment leaves open). An `in` list's length is checked before
  de-duplication. Errors: the logic's first, then one per invalid condition (its first problem), in order; more than 20
  conditions is reported alone. `FilterError.index` is `null` for a filter-level error; `filterErrorField` maps errors to
  `filters.conditions[<i>]`, `filters.logic`, `filters.conditions` (too many) or `filters` (a filter that is not an
  object or conditions that are not a list — `segment.filter.invalid_value`, the key list has no dedicated key). A
  condition that is not an object is `unknown_field`. Only `list_too_long` / `too_many_conditions` carry a param
  (`max`); the texts name no condition position (the field path does). Unknown keys are dropped.
- **I4 (T005)** — the WhatsApp opt-out line has no `_no_phone` variant (replying STOP needs no phone):
  `optOutLineKey('whatsapp', false)` = `campaign.opt_out.whatsapp`; SMS and e-mail use `…_no_phone` (with `{{clinic}}`)
  when the branch has no phone. `isStopButton` also collapses inner spaces (`' stop  promotions '`).
- **I5 (T006)** — shared `toCsv`: a cell containing a carriage return is quoted too (the 021 writer quoted only `"`, `,`
  and `\n`, so a bare CR would have split a row; no 021 export or test relies on it); with `headers` the header row is
  written even for no rows; `guardFormulas` applies to text cells (strings, array cells, header labels) only — numbers and
  booleans the code wrote stay as they are. E.164 phone numbers start with `+`, so a guarded export writes them `'+966…`
  (rule 11 as written).
- **I6 (T008)** — default marketing wording: *Hello {{patient_first_name}}, news from {{clinic_name}}:* + newline +
  `{{custom_message}}` (Arabic likewise); the e-mail bodies follow the existing e-mail convention (*Dear
  {{patient_name}}* … *Kind regards, {{clinic_name}}*), subject `{{clinic_name}}`. Seed names *Marketing message — <channel>*.
- **I7 (T009)** — `presentMessage` returns `campaign` right after `resend_of_id`; the 023 exact-key assertions in
  `tests/communication/history.test.ts` and `list-resend.test.ts` now list `campaign`.
- **I8 (T010)** — locale scaffolding: `campaign.start_invalid` names the 30 days in the text (contracts give it no
  param); `campaign.body_too_long` nests `$t(campaign.languages.{{language}})`, so callers pass `language` and `limit`;
  `notification.campaign_completed.body` is a plural family on `count` (released) with `{{failed}}` (excluded) as a plain
  number; `notification.campaign_cancelled.body` nests `$t(campaign.cancel_reasons.{{reason}})`. The server's i18next
  escapes interpolated values by default — the campaign runner and the opt-out line must render with
  `interpolation: { escapeValue: false }` (as `notification.service.ts` already does) so a clinic name with `&` stays
  intact. Client: consent history lines are `consent.marketing_line.<agreed|withdrawn>_<method>`; date fields word their
  comparisons from `segments.date_operators`; plural families `segments.patients_count`, `campaigns.audience`,
  `campaigns.send_to`, `campaigns.schedule_for`; `audit.entities.segment` / `campaign` labels.
- **I9 (T011, T012)** — no architecture test ties the audit registry to mounted routes, so registering `segments` and
  `campaigns` before their routes exist needed no accommodation. `saveBlob` puts the link in the document for the click,
  removes it at once and revokes the object URL on the next task (not synchronously); `utils/svgImage.ts` `downloadBlob`
  and `documents.ts` `downloadDocument` were left as they are (outside the two copies T012 names).
- **I10 (T015)** — local days: `registration_date` is an instant, so it is compared as its day in the organisation's zone
  (`(col AT TIME ZONE 'UTC') AT TIME ZONE <tz>`); `last_visit_date` already holds the visit's own calendar day
  (`encounter_date`, written at UTC midnight by `encounter.repository.ts` `setPatientLastVisit`), so it is compared as
  `last_visit_date::date` — shifting it by the zone would move a visit to the previous day in a zone west of UTC
  (research R3 converted both). Age is `date_part('year', age(<local date>::timestamp, date_of_birth::timestamp))`
  (explicit timestamps: `age(date, date)` would resolve to the `timestamptz` overload and depend on the session zone).
  Statuses (patient active, visit completed, appointment scheduled / confirmed, plan presented / accepted / in progress,
  `OPEN_STATUSES`) are bound values compared as `::text`; operators and column expressions come from fixed maps keyed by
  the validated field and operator. An appointment at exactly the current local minute counts as upcoming (`>=`).
- **I11 (T015, T019)** — preview / segment routes: `filters` is required on create and preview (absent or not an object →
  422 on `filters`, `segment.filter.invalid_value`); `checkFilters` runs after the express-validator chains, so a bad
  name or description answers first and the filter's errors come in a second round (the client validates filters before
  sending). The stored and returned filter is the normalised one. `PatientRow.name` joins first, second and last names;
  `name_ar` is `null` when no Arabic part exists; `last_visit_date` is `YYYY-MM-DD`; `outstanding_balance` a 2-decimal
  string. `GET /segments/options` lists every branch of the organisation (closed ones too — they still filter), main
  first then by name; cities, countries and tags in their most frequent trimmed spelling, ties alphabetical;
  nationalities by count then code. `eligibility(candidate, channel)` is exported from `segment.service.ts` with
  `candidatesIn(ctx, filter, { marketingOnly })` and `reachOf` for the campaign module; no consent record = `DEFAULT_CONSENT`.
- **I12 (T019)** — saving counts: `POST /segments` counts and stores `patient_count` / `counted_at`; `PUT` counts again
  only when `filters` is sent; `GET /segments/:id` stores the count with `updated_at` kept (a cache, not an edit — the
  list's *counted …* comes from `counted_at`). `description: ''` or `null` clears it; unknown body fields are ignored
  (`pick`). `q` (≤ 120) searches the name ignoring capitals. Success messages `messages.segment_saved` /
  `messages.segment_deleted` and field labels `fields.filters` / `fields.marketing_only` were added (en, ar).
- **I13 (T019)** — the audit diff (`audit.service.ts` `same`) now treats a foreign-key column against the reference the
  API returns for it (`created_by: uuid` vs `created_by: { id, name, name_ar }`) as unchanged when the ids match, so a
  segment update's diff lists only what changed (`name`, `description`, `filters`, `updated_by`, counts) — previously every
  update of a resource returning a `PersonRef` under its column name would have recorded a spurious change.
- **I14 (T022)** — export: phone, WhatsApp number and e-mail are written as stored on the file (not the canonical form),
  so a `+966…` number is written `'+966…` by the formula guard (I5); no consent record exports the defaults (Yes, Yes, Yes,
  No); file name `segment-<slug>-<org date>.csv` where the slug keeps letters and digits of any script (an Arabic name
  stays Arabic; `Content-Disposition` carries an ASCII fallback and `filename*`), other runs become `-`, at most 60
  characters, `patients` when empty. The body takes only `marketing_only` as a real boolean — any other field is refused
  on `body` with the new key `validation.unknown_fields` (en, ar). A refused export (too large, 404) records nothing; the
  entry's description is `export segment <id>`.
- **I15 (T016, T017)** — client builder: the kit `Select` gained an optional `group` per option (rendered as `<optgroup>`
  — an extension, not a new primitive) for the grouped field picker. Text values (city, country, tag), nationalities,
  branches, birth months in a list and every `in` list use one value picker inside `ConditionRow` — the known values in a
  `Combobox` (loaded on focus) and the chosen ones as removable `Chip`s; free text (*Use “…”*) only for city, country and
  tags. A new row starts as the catalogue's first field and comparison (*Gender is Male*); changing the field resets the
  comparison and value to sensible defaults (age 30, 180 / 30 days, today's date, this month, Yes), keeping a value when
  only the comparison changes and its shape still fits. A preset also fills the name when it is empty (so *New segment →
  preset → Save* is 3 clicks without typing). The preview is asked 400 ms after the last change and only for a filter the
  client accepts; an invalid row shows its reason and a warning, and *Save* stays disabled.
- **I16 (T020, T023)** — a saved segment's page shows its own evaluation (`GET /segments/:id`: counts and the patients
  page by page) while its conditions are unchanged; edited conditions get the live preview with a note until saved.
  *Save* is enabled only with changes; a Segmentation Read holder without Write sees the page read-only (export stays).
  `timeAgo` already existed in `utils/date.ts` (023) and is reused. The browser cannot read `Content-Disposition` from the
  cross-origin API (CORS exposes no header), so the client names the file itself with the server's rule
  (`components/segments/exportFile.ts` `exportFileName`, using the device's date) unless the header is readable, and the
  toast's row count is read from the file (record breaks outside quotes, header excluded).
- **I17 (T027)** — the one-patient `send` **and** `preview` refuse a marketing template (422 `message.marketing_campaign_only`
  on `template_id`), checked right after the template is loaded and before the inactive / channel checks, so the dialog
  cannot even preview one. `queueCampaignMessage` re-checks active → marketing → channel → recipient (`patient_inactive`
  first) and writes no row for an excluded patient. The opt-out line uses the branch phone, else the organisation's (the
  `{{branch_phone}}` rule), else the `_no_phone` line with the clinic's name in the message's language; it follows a blank
  line. A release whose text passes the channel's limit (a longer name than the dry run's sample) shortens the text, never
  the line. The worker sends a WhatsApp campaign message as the approved template name the campaign **copied** for the
  message's language (`SENDING_SELECT` reads `campaign.content`), not the template's current name — the release decided
  about the opt-out line from that same copy (FR-012). `OutgoingMessage.marketing` is set only on campaign messages
  (absent otherwise); an empty `SMS_MARKETING_SENDER` falls back to `SMS_SENDER`.
- **I18 (T028)** — dry run and creation: the routes check the segment (404) between the id check and the body's shapes
  (`campaign.controller.ts` `requireSegment`), so the contract's order holds (422 malformed id, 404 segment, 422 shapes,
  then the service). A part with both `template_id` and `body` uses the template; languages other than `ar` / `en` are
  ignored (`content_required` when neither is sent); `name` absent or empty = `<segment name> — <organisation's date>`
  (the segment name cut so the whole fits 120). `custom_message` is trimmed (empty = none) and checked against
  `CAMPAIGN_LIMITS.CUSTOM_MESSAGE_MAX` when the request comes. An unknown placeholder (`{{nickname}}`) is refused like a
  disallowed one (`campaign.placeholder_not_allowed`); the field is `content.<lang>.body` / `.subject` for own text and
  `content.<lang>.template_id` for a template (also `subject_required` for an e-mail template without a subject).
  `start_at` must be after now (equal is refused) and at most `MAX_START_DAYS` ahead. `body_too_long` names
  `content.<lang>.body` (own text) or `content.<lang>.custom_message` (a template — the part the user controls). The
  `Plan` also returns `name` (what the campaign would be called). The audience is evaluated at the dry run's moment;
  `excluded` lists only reasons with a count, in `EXCLUSION_ORDER`, and never `already_contacted_today` (it depends on the
  release day — the plan's `eligible` equals the segment preview's reach on the channel, SC-008). The two audience
  refusals (`no_eligible_recipients`, `audience_too_large`) carry `error: { audience }` so the dialog can still show who
  is excluded and why (client: `ApiError.details.audience`). `matched_count` / `eligible_count` stay 0 until the start
  (data-model); the creation's audit entry records the dry run's eligible count. `released_count` = released recipients.
- **I19 (T029)** — runner: one tick starts the due campaigns, releases, then completes, so a *Send now* campaign of a few
  patients completes in the tick that starts it; the completion check also runs outside the window (it sends nothing). The
  window's start is inclusive and its end exclusive (21:00 is outside, as 023's send window). A system cancel at the start
  stores that evaluation's `matched_count` / `eligible_count` / `excluded_counts` (not for `channel_unavailable`, checked
  before evaluating), creates no recipients and leaves `started_at` empty; a start is one transaction (status move +
  recipients). Pending recipients are released across the organisation's sending campaigns ordered by `started_at`,
  `created_at`, then patient number. `excluded_counts` is recounted from the recipient rows after a batch with exclusions
  (start and release reasons together); `eligible_count` keeps the start's number. *Campaign finished*: `count` = released
  recipients, `failed` = excluded ones. Organisations whose status is not active are skipped. `runCampaignTick(now,
  { rate })` accepts `rate: 0` (start only — tests, and `scripts/campaign-tick.ts --rate`). Copied conditions that no
  longer validate are logged and the campaign left scheduled (impossible with today's catalogue). An error in one
  organisation is logged and does not stop the others; the lock is released in `finally`.
- **I20 (T030)** — `GET /communication-settings` returns `marketing_window_start` / `marketing_window_end`; `PUT` takes them
  with the send window's HH:mm validator; the send window's order is checked first, then the marketing window's (422
  `communication.marketing_window_order` on `marketing_window_end`); both windows are in the audit snapshot (an unchanged
  one adds nothing to the diff). Client: a *Marketing window* card under the send window (two `TimeField`s + the hint);
  both window cards carry an `aria-label` (named regions — the page test scopes the two *From* / *To* pairs by them).
  Server field labels `fields.marketing_window_start` / `_end`, `fields.content`, `fields.start_at` added (en, ar).
- **I21 (T033, T034)** — `GET /campaigns` items, `GET /campaigns/:id` and the cancel's answer are one shape: `Campaign` +
  `filters` (the conditions the campaign **copied** — the campaign page words them; the segment may have been edited or
  deleted since, §21 #8) + `messages` (every message status, 0 when none — one `groupBy` per page, so the list can show
  sent / failed per campaign). The cancel answers that summary (message `campaign.cancelled`, new server key en + ar) so
  the page updates without a reload. Cancel = one conditional update `WHERE id, organization_id, status IN (scheduled,
  sending)`; a campaign that moved meanwhile (runner start / completion) answers 409 `campaign.not_cancellable` like a
  completed or cancelled one. Recipients are ordered by patient number then id; `patient.name` joins first, middle and last
  names as `PatientRow` does. Validation: `status` must be one of the enum (422 on `status`), `skip` / `take` the shared
  `pagination()`, a malformed id 422; detail, recipients and cancel answer 404 `campaign.not_found` for another
  organisation's or an unknown campaign; any body field on cancel → 422 `validation.no_body` on `body` (as 023's
  notifications). The audit diff (`audit.service.ts` `same`) now compares JSON objects whatever their key order (keys
  sorted recursively, arrays kept): Postgres JSONB stores keys in its own order, so a campaign's `excluded_counts` — which
  the API lists most telling reason first — no longer counts as a change; a cancel's diff is exactly `status`,
  `cancelled_at`, `cancelled_by`, `cancel_reason`.
- **I22 (T031)** — `CampaignDialog` shows **both language parts at once** (stacked sections, each heading with a ✓ when
  ready) instead of the contract's language tabs: §6a — typing the offer in Arabic and English needs no tab click, so
  *Send campaign → type → Send to N* stays 2 clicks. Each part's template `Select` lists the channel and language's active
  marketing templates (the default first, then by name), *Own text* and *Do not send in <language>* (how a campaign goes
  out in one language only; none chosen → `campaigns.dialog.no_language`). When the chosen text has `{{custom_message}}`
  the offer is required to send (the dry run still runs and shows it empty); other empty placeholders are only warned
  (`campaigns.dialog.unfilled`). Channel set-up: `GET /communication-settings` `channels` when the user holds Message
  Templates Write; otherwise — and always as a fallback — a 409 from the dry run or the creation marks that channel *Not set
  up* and the dialog moves to the next one (WhatsApp first). The dry run runs at once, then 400 ms after the last change,
  only for enough content (a template, or own text with its body and, for e-mail, its subject) and a valid *Later*; the
  name is not sent with it (it only names the campaign). *Later* pre-fills tomorrow 10:00 (device time) and is checked on
  the client (after now, ≤ 30 days) before the server. The default name mirrors the server's (`<segment> — <device date>`,
  cut to 120). An audience refusal (`ApiError.details.audience`) still shows the audience line and the exclusion badges,
  with the server's text in a warning and the button at 0 (*Send to 0 patients*; the Arabic zero form). Success: toast
  `campaigns.dialog.created_now` / `created_later`, the dialog closes, the campaign page opens.
- **I23 (T031)** — entry points: the saved segment's header *Send campaign* (secondary) and a ghost *Send campaign* row
  action on *Segments* (aria-label naming the segment), both only with `segmentation:write` **and** `messages:send`. On the
  segment page the button is disabled while its conditions or name have unsaved edits (title *Save your changes to the
  segment first*): a campaign copies the **saved** conditions.
- **I24 (T032)** — `MessageTable` shows *Campaign: <name>* under the type as a `Chip` that opens the campaign for
  Segmentation Read holders, a neutral `Badge` for everyone else; `channels.ts` `isResendable` also requires `campaign` to
  be empty, and the client `Message` type gains `campaign`. The *Messages* page's type filter already offered *Marketing*
  (`TEMPLATE_TYPES`, T008) — only a test was added. `MessageTemplateDialog`: the type option reads *Marketing — used by
  campaigns* with a hint under the type when chosen; for WhatsApp the approved-template hint becomes *Use an approved
  MARKETING template with the Stop promotions button*. `SendMessageDialog` drops `marketing` templates right after loading
  them (the server refuses them anyway, I17).
- **I25 (T035)** — *Campaigns* counts *Sent* = sent + delivered + read, *Failed* = failed, *Excluded* = every
  `excluded_counts` reason together (helpers in `campaignStatus.ts`). The campaign page's `StatsGrid` adds *Queued*, so the
  message counts add up to *Released*; a scheduled campaign shows a note that patients are counted at its start. The
  cancel confirmation names `matched − released − excluded` patients not yet sent (a scheduled campaign: *Nothing has been
  sent yet*). Polling every 15 s while `sending` reloads the campaign and the recipients' page; the interval is cleared
  when the campaign leaves `sending` or the page unmounts. `RecipientsTable`: *All / Sent / Excluded / Not yet* (25 a page);
  a released recipient shows their message's status badge, a pending one of a cancelled campaign *Not sent — campaign
  cancelled*; the reason column gives the exclusion or the message's skip / failure reason (`channels.ts` `reasonOf`).
  Click counts: sidebar *Marketing → Campaigns* 1; *Campaigns → row → Cancel campaign → confirm* 3; the *Campaign
  finished* notification → the campaign page 1 (tested through `AlertsBell`).
- **I26 (T036, T037)** — consent method on `PUT /patients/:id/consent`: the marketing columns are written when
  `marketing_opt_in` switches (the method sent, else `in_person`) or when a **different** method alone is sent while
  marketing is (and stays) on; the same method again changes nothing (no new time, no audit entry). The method alone
  while marketing is off answers 422 `consent.nothing_to_change` (there is nothing it could describe); a method sent with
  a channel flag while marketing stays off is ignored (the marketing columns stay as they were). Anything but `in_person`
  / `phone` / `signed_form` — `patient_reply`, `IN_PERSON`, `''`, `null`, a number — is 422 on `marketing_method` with the
  new key `consent.method_invalid` (field label `fields.marketing_method`; en, ar). The audit snapshot adds
  `marketing_method` only (its time and user are the entry's own). Contract-driven changes to 023 tests:
  `tests/communication/consent.test.ts` — the defaults' exact `GET` body lists the three new (null) fields and the
  switch-on diff includes `marketing_method: null → in_person`.
- **I27 (T040)** — `optOutByWhatsApp(e164, now)`: patients of the whole installation (any status — switching marketing
  off is always safe) whose `whatsapp_normalized` is the number, or whose `whatsapp_number` is null or `''` and whose
  `phone_normalized` is (the 023 recipient rule), with marketing on. Marketing on implies a record (none = the defaults,
  marketing off), so it is a `findMany` + one conditional `updateMany` (`marketing_opt_in = true` in the WHERE) instead of
  an upsert: other flags kept, `consent_date` now, `updated_by` / `marketing_changed_by` null; a second stop finds nobody
  (`opted_out` 0, the time not stamped again). No audit entry.
- **I28 (T040)** — `incomingOf(payload)`: `from` keeps its digits and becomes `+<digits>`, skipped unless E.164; values
  are `text.body` (type `text`), `button.payload` and `button.text` (type `button`), `interactive.button_reply.id` and
  `.title` (type `interactive`; list replies and other types ignored). A text stops only when the whole text is a stop
  word; a button or interactive reply when its payload, id or label is a stop-button payload or a stop word. Status
  reports are applied first, then the stop replies; the answer is always `{ processed, opted_out }` (`opted_out` = patients
  switched off) — the 023 `tests/communication/webhook.test.ts` exact `{ processed }` assertions now read
  `{ processed, opted_out: 0 }` (contract).
- **I29 (T038, T041)** — `ConsentCard`: the method `SegmentedControl` shows while marketing is on, with the recorded
  method (none selected for a record from before 024). Switching marketing on always records *In person* (the default);
  choosing *By phone* / *Signed form* then re-saves the method alone (contract: "changing the method alone re-saves");
  clicking the shown method again sends nothing. Switching marketing **off** records the withdrawal with the method shown
  (quickstart step 2: *By phone* → off → *Withdrawn by phone on …*); the control's hint `consent.method.card_hint` says
  so. The marketing line (`consent.marketing_line.*`) appears once marketing consent has changed with a method (hidden
  while saving); dates as the card's existing line (`toLocaleDateString`, `ar-SA` / `en-GB`), the user in the reader's
  language (`namePair`); a patient reply has no user. The client consent rules (`DEFAULT_CONSENT`,
  `STAFF_CONSENT_METHODS`, `registrationConsentInput`, `marketingLineKey`) live in `components/messages/consent.ts`, not
  in `api/consent.ts` — tests auto-mock the API module and Vitest's automock empties exported arrays.
- **I30 (T038)** — registration: `PatientForm` takes `consent={{ readOnly }}` (only *Add patient* passes it — *Edit
  patient* and the booking dialog's `QuickPatientDialog` keep the defaults); `PatientFormExtras.consent` is `null` when the
  form does not offer the choices. Without Patients Update the choices are shown read-only (the defaults; nothing is
  sent). *Add patient* records, after the photo, only the switches that differ from the defaults plus the method when
  marketing is on (`{ marketing_opt_in: true, marketing_method: 'in_person' }` for one tick); a refusal leaves the patient
  registered and shows a 10-second warning toast `consent.registration_failed` with the action *Open Messages* →
  `/patients/<id>?tab=messages` (both submit paths). New client keys `consent.registration_failed`,
  `consent.open_messages`, `consent.method.card_hint` (en, ar). Clicks: registration +1 (the marketing toggle, *In
  person* pre-set; +1 more for another method); hub *Messages* tab → marketing toggle 2 (+1 for *By phone*).
- **I31 (T042)** — SC-008 (`tests/segmentation/consistency.test.ts`): the preview, the saved segment, the export and the
  dry run go through HTTP at the request's moment; the campaign is created through HTTP with `start_at` = tomorrow 10:00
  in the clinic's zone (inside the marketing window whatever the hour of the run) and started by `runCampaignTick(start)`.
  "The same moment" is kept by the filter, not by faking the clock (Jest's fake timers would also stop BullMQ's and
  ioredis's timers): text, an age range far from every patient's birthday, completed visits and the open balance cannot
  change between the two moments; `segmentService.preview(…, start)` evaluated at the start's own moment is compared too.
  The test compares the same **patients** (sample, export rows, campaign recipients), not only the counts, and covers §21
  #1 (inactive, deceased and another organisation's patient matching every condition, with marketing consent: in none).
- **I32 (T042)** — `tests/segmentation/performance.test.ts` (SC-001, SC-005) imports the app, supertest and the database
  helpers inside `beforeAll` (`await import`), so the skipped file opens no Redis or Prisma connection and a normal
  `jest --runInBand` still exits on its own. Seeding: `createMany` batches of 1 000 rows (below Postgres's 32 767 bind
  parameters), then `ANALYZE`, then one `GET /segments/options` so connection set-up is not measured. Measured through
  HTTP: the three-condition preview (SC-001), the no-condition preview and one on the computed fields (each ≤ 2 s), the
  export of the 10 000 women (≤ 10 s); the timings are logged with `console.log` in `afterAll`.
- **I33 (T042)** — SC-006 (`tests/segmentation/reminders-during-campaign.test.ts`) asserts on the send queue itself: after
  one campaign tick and the 023 `runTick` of the same minute it holds exactly `rate` campaign jobs and the reminder's job
  (`runTick`'s recovery re-adds the queued campaign messages under their own job ids — a no-op), so at most `rate` jobs can
  stand ahead of the reminder; with the worker's limiter (20 a second) that is ≤ 3 seconds at the default rate of 60. The
  reminder's patient is also the first recipient released that minute — the `r24:` and `mkt:` keys never meet. Fixed
  dates in 2030 as in the 023 trigger tests; the 5 000 patients, consents and pending recipients are `createMany` batches.
- **I34 (T042)** — §21 coverage (`tests/segmentation/README.md`): three cases had partial coverage and got a test —
  `evaluate.test.ts` §21 #2 for a missing city / country (no `eq` / `in` match even listing every known city; a patient
  without tags matches every *does not contain*); `campaign-runner.test.ts` §21 #3 (excluded patients have no message and
  an empty `GET /patients/:id/messages`) and §21 #8 end to end (the segment edited, then deleted, and the template rewritten
  after the creation: the campaign still starts with its copied conditions and sends its copied text).
- **I35 (T044, browser walk)** — the campaign page also reloads every 15 s while the campaign is `scheduled`, not only
  while `sending`: a *Send now* campaign starts at the next runner tick, and the page that opens right after *Send to N
  patients* kept showing *Scheduled* with zeros until reloaded by hand (found in the walk; test added in
  `client/src/test/pages/Campaign.test.tsx`). Walk results (EN + AR, log drivers, built server + `vite preview`): a doctor
  has no *Marketing* section and `/marketing/segments` returns to the dashboard; *New segment* → *Agreed to marketing* →
  *Save* = 3 clicks (the preset names the segment); the preview counted 12 / 3 agreed / WhatsApp 2 / SMS 3 / e-mail 0;
  the export (API) had a BOM, 27 columns, 3 rows = the count, Arabic headers with `Accept-Language: ar`; *Send campaign*
  → (offers typed) → *Send to 2 patients* = 2 clicks, WhatsApp and both default marketing templates pre-selected,
  samples ending with the opt-out line; the runner completed it within a minute (3 matched, 2 sent, 1 excluded *opted
  out of this channel*) and the bell had one *Campaign finished* notification; a second (SMS) campaign the same day
  excluded the two patients already contacted (*already contacted today*) and sent to the third; the hub's *Messages* tab
  showed *Campaign: …* without *Resend* and *Agreed by phone on … — Admin User*; registration showed the four choices
  with marketing off and *In person* pre-selected when switched on. The webhook STOP reply needs the `meta` provider
  (404 with `log`) — covered by `tests/segmentation/stop-replies.test.ts`, not walked.
