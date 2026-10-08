# Feature Specification: Communication Center

**Feature Branch**: `023-communication-center`

**Created**: 2026-10-08

**Status**: Draft

**Input**: User description: "Communication center — implements Spec §13 Module 9 (MessageTemplate, Message, Notification entities; placeholders; automated triggers table; business rules 1–9; all template, message and notification endpoints; Redis usage) and §21 Communication edge cases 1–4; covers phases.md Phase 5 "Message templates CRUD", "Message sending (manual)", "Patient communication history", "WhatsApp integration (basic)", "Background job processor (Bull)", "Automated appointment reminders" and "System notifications". Channels are pluggable providers configured by environment variables (WhatsApp Business API, SMS gateway, SMTP); every automated message checks MarketingConsent first and deduplicates by patient + template type + date." (Full prompt in `specs/README.md` § 023.)

**Source**: MVP Phase 5 (Communication & Reports) is the next roadmap item after billing 022 (owner, 2026-10-08:
"don't stop until you finish all the project"). The clinic can book, treat and bill, but cannot tell a patient about
an appointment, remind them, or ask them to pay. Front-desk staff phone patients one by one; no-shows go unnoticed
until the slot is lost. The MVP's critical path (§22 steps 6, 7 and 21) needs a WhatsApp confirmation, a 24-hour
reminder and a payment reminder, sent or at least logged.

**Spec sections implemented**:
- §13 Module 9: MessageTemplate, Message, Notification; the placeholders; the automated triggers table; rules 1–9;
  the endpoints; Redis usage (queue, rate limits, cached unread count). Amended (v1.18) for automation settings,
  delivery receipts, skipped messages and the consent check.
- §14: the **MarketingConsent** record and its two endpoints are brought forward from 024 because rule 1 cannot be
  checked without it (decision D1). Segments and campaigns stay in 024.
- §6 rule 12: the top bar's bell gains §13's stored notifications next to 021's derived alerts.
- §19: communication tables and indexes. §20: Messages rows + a new Message Templates row. §21: Communication edge
  cases 1–4 and new ones. §17: every staff write audited.

**phases.md items covered**: Phase 5 — Message templates CRUD, Message sending (manual), Patient communication
history, WhatsApp integration (basic), Background job processor (Bull), Automated appointment reminders, System
notifications. Also the first half of *Marketing consent management* (the consent record; 024 adds campaigns).

**MVP spec amendment (v1.18, to be applied before planning — constitution I)**: §13 automation settings, trigger
rules, send window, skipped status, delivery receipts, retries, rate limits, notification events; §14 consent
record now (024 keeps segments); §6 rule 12 note; §18 Message states; §19; §20 Message Templates row and notes;
§21 Communication #5–#12.

**Builds on**: 007 appointments, 013 phone matching (canonical international numbers), 020 follow-ups, 021 hub tabs,
alerts bell and Today board, 022 invoices and patient balance, 004 BullMQ queue and audit worker.

**Out of scope**:
- Patients replying to messages (two-way chat, "reply 1 to confirm"), an inbox, chatbots.
- Bulk sends, segments and marketing campaigns (024 — they use the `marketing_opt_in` recorded here).
- Push notifications to phones, desktop notifications, e-mail copies of staff notifications.
- SMS and e-mail delivery receipts (the provider's "delivered" for SMS/e-mail is not tracked; WhatsApp's is).
- Message cost tracking and provider billing.
- Rich media (images, PDF attachments such as the invoice PDF) in messages.

## Decisions taken for the owner (no clarification session — owner asked not to stop, 2026-10-08)

Each is the default a clinic of this kind expects; the owner can change any of them at the quickstart walk.

- **D1 — Consent record now.** The patient's communication preferences (WhatsApp, SMS, e-mail on by default;
  marketing off by default — §14 rules 1–2) are recorded in this feature, on the patient file, by anyone with
  Patients Update. 024 adds segments and campaigns on top.
- **D2 — Service messages use the channel opt-ins; marketing needs `marketing_opt_in`.** Every trigger in §13 is a
  service message. An opted-out channel is skipped and the next channel in the trigger's order is tried (§21 #1);
  manual messages may not use an opted-out channel either.
- **D3 — Who manages templates.** A new §20 row *Message Templates — Write* (Owner, Admin) covers templates and the
  automation settings. Picking a template to send needs only Messages Send.
- **D4 — Automation on by default for the appointment confirmation, the 24-hour reminder, the overdue payment
  reminder (7 days after the due date) and the follow-up message; off for the 2-hour reminder and the
  invoice-issued message.** Nothing is sent through a channel the server has no provider for.
- **D5 — Doctors' (b) read.** A doctor sees the communication history of their own patients (an appointment or a
  visit with them — the 021 definition), without the text of payment messages; the clinic-wide message log is not
  theirs.
- **D6 — A send window** (default 08:00–21:00, the branch's time): an automated message due outside it waits for the
  window to open if that is still before the event, otherwise it is skipped.
- **D7 — Skipped is recorded.** When an automated message cannot go out for a patient-level reason (every channel
  opted out, no number or e-mail, no active template), the message is stored as *skipped* with the reason, so the
  front desk can see why a patient got nothing.
- **D8 — Deduplication** key = patient + trigger + the date the message is about (appointment date, issue date,
  overdue day, follow-up date); confirmations are keyed by appointment, so a rebooking is confirmed again. The
  24-hour and the 2-hour reminders are two triggers; a scheduler running twice sends once.
- **D9 — WhatsApp approved templates.** A message template may carry the name of its approved WhatsApp template;
  automated WhatsApp messages use it, so they can be delivered outside WhatsApp's 24-hour conversation window.
- **D10 — Rate limits**: a user may send at most 30 manual messages a minute, and at most 10 manual messages go to
  one patient a day.
- **D11 — Stored notifications** are created for events the derived alerts cannot show: an appointment booked,
  rescheduled or cancelled for a provider by someone else, a manual message that finally failed (to its sender),
  and a daily summary of failed automated messages (to Message Templates Write holders). Read notifications are
  removed after 90 days.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Send a message to a patient from their file (Priority: P1)

A receptionist opens a patient's file and presses *Message*. They pick a template (or write freely), the text is
filled in with the patient's name, the next appointment, the clinic's phone and so on, they see exactly what will be
sent and on which channel, and press *Send*. The message is queued, goes out through WhatsApp, SMS or e-mail, and
appears in the patient's history with its status. From an appointment they can send a reminder, and from an invoice a
payment reminder, with that appointment or invoice already filled in.

**Why this priority**: §13 rule 5; today staff copy numbers into their own phones, with no record.

**Independent Test**: with the development (log) providers, open a patient, send the *Appointment reminder* template
on WhatsApp from their next appointment, and confirm the message shows as *Sent* in the patient's *Messages* tab with
the appointment's date and time filled in, in the patient's language.

**Acceptance Scenarios**:

1. **Given** a patient with a WhatsApp number and an upcoming appointment, **When** the receptionist presses
   *Message*, picks *Appointment reminder* and presses *Send*, **Then** a message with every placeholder filled is
   queued and then shown as *Sent* in the history, with the template, channel, recipient, sender and time.
2. **Given** the patient opted out of WhatsApp, **When** the send dialog opens, **Then** WhatsApp is shown as opted out
   and cannot be chosen; SMS (if opted in) is offered instead.
3. **Given** a template that uses `{{invoice_amount}}` opened without an invoice, **When** the preview is shown,
   **Then** the unfilled placeholder is highlighted and *Send* is refused until the text no longer contains it.
4. **Given** the receptionist sent 10 manual messages to this patient today, **When** they send another, **Then** it
   is refused with a clear reason.
5. **Given** an Arabic-speaking patient (preferred language Arabic) and a template type with both languages,
   **When** the dialog opens, **Then** the Arabic template is pre-selected; the user may switch to English.
6. **Given** a user without Messages Send (assistant, accountant), **Then** no *Message* action is shown and the API
   refuses a send.

---

### User Story 2 - Appointments are confirmed and reminded automatically (Priority: P1)

When an appointment is booked the patient receives a confirmation; 24 hours before it (and, if the clinic turns it on,
2 hours before) they receive a reminder. Reminders are sent only while the appointment is still scheduled or
confirmed; a cancelled or rescheduled appointment stops its pending reminders, and the new appointment gets its own.

**Why this priority**: §13 triggers 1–3, §22 steps 6–7; reminders are the main tool against no-shows.

**Independent Test**: book an appointment for the day after tomorrow, check the confirmation in the history, move the
clock (or the appointment) so the 24-hour mark passes, and confirm exactly one reminder; cancel another appointment
before its reminder and confirm none is sent.

**Acceptance Scenarios**:

1. **Given** the confirmation is on, **When** an appointment is booked for a future time, **Then** one confirmation is
   queued for the patient (no confirmation for a walk-in booked as checked in or for a time already past).
2. **Given** an appointment 3 days ahead, **When** the 24-hour mark is reached, **Then** one reminder is sent within 5
   minutes, even if the scheduler checks twice or the server restarted in between.
3. **Given** an appointment booked 10 hours ahead, **Then** no 24-hour reminder is sent (its time has passed); the
   confirmation covers it.
4. **Given** an appointment cancelled, marked no-show or checked in before its reminder time, **Then** the reminder is
   not sent (§13 rule 2).
5. **Given** an appointment at 08:30 and the 2-hour reminder on, **When** its time (06:30) is outside the send window
   (08:00–21:00), **Then** it is sent at 08:00; for an appointment at 07:30 it is skipped.
6. **Given** a patient opted out of WhatsApp but not SMS, **Then** the reminder goes by SMS (§21 #1); opted out of
   both, **Then** a *skipped — opted out* entry is recorded.
7. **Given** the same patient has two appointments the same day, **Then** they get one reminder of each kind for that
   day (§21 #4), naming the earlier appointment.

---

### User Story 3 - Every message is tracked (Priority: P1)

Staff can see every message a patient was sent — manual or automatic — with its status (queued, sent, delivered, read,
failed, skipped) and, for failures, the reason. The front desk and the owner have a clinic-wide *Messages* page
filtered by date, status, channel, type and patient, where failed messages can be resent.

**Why this priority**: §13 rule 6; without a record nobody knows whether a patient was told.

**Independent Test**: send one message to a valid number and one to an invalid number; confirm the first is *Sent*,
the second *Failed — invalid number* without retries; resend a failed message after fixing the number.

**Acceptance Scenarios**:

1. **Given** a provider error that may pass (rate limit, timeout), **When** a message fails, **Then** it is retried up
   to 3 times with growing waits (§13 rule 4, §21 #3) and only then marked *Failed* with the last reason.
2. **Given** a number that is not a valid phone number, **Then** the message is *Failed — invalid number* at once, not
   retried (§21 #2).
3. **Given** a failed message, **When** a Messages Send holder presses *Resend*, **Then** a new message with the same
   content is queued to the patient's current number, linked to the failed one.
4. **Given** the receptionist, **When** they open *Messages*, **Then** they see all messages of their branch; filters
   narrow the list; each row opens the patient.
5. **Given** a doctor, **When** they open a patient's *Messages* tab, **Then** they see the history only if the
   patient is theirs, and payment messages show their type and status without their text (D5).

---

### User Story 4 - The clinic writes its own templates and chooses what is automatic (Priority: P2)

The owner or the admin keeps the clinic's templates — a type, a channel, a language, a subject for e-mail, a body with
placeholders — and switches each automatic trigger on or off, chooses its channel order, the overdue reminder delay
and the send window. The page shows which channels are set up on the server. The clinic starts with ready-made
templates in Arabic and English for every type.

**Why this priority**: §13 rule 3 and the templates CRUD; the defaults work, but every clinic words its messages
differently.

**Independent Test**: edit the Arabic appointment reminder, insert `{{doctor_name}}`, save, and send it from a
patient; switch the 24-hour reminder off and confirm no reminder is created at the next mark.

**Acceptance Scenarios**:

1. **Given** a new organisation, **Then** active templates exist for every type, channel and both languages.
2. **Given** a template body with an unknown placeholder (`{{patient_nmae}}`) or one the type cannot fill
   (`{{invoice_amount}}` in an appointment reminder), **When** it is saved, **Then** it is refused naming the
   placeholder.
3. **Given** an e-mail template without a subject, **Then** saving is refused.
4. **Given** a template is deactivated, **Then** it is no longer offered or used by triggers; past messages keep their
   text.
5. **Given** WhatsApp is not set up on the server, **Then** the settings page says so and triggers fall through to
   their next channel.
6. **Given** a receptionist, **Then** they can pick templates when sending but cannot open the templates page.

---

### User Story 5 - The patient's communication preferences (Priority: P2)

On the patient's file the front desk records whether the patient accepts WhatsApp, SMS and e-mail messages and,
separately, marketing. Service channels are on by default; marketing is off until the patient agrees. A change takes
effect for every message not yet sent.

**Why this priority**: §13 rule 1 and §14 rules 1–2 — sending to a patient who said no is the one thing the clinic
must never do.

**Independent Test**: switch a patient's WhatsApp off, book an appointment, and confirm the confirmation goes by SMS;
switch SMS off too and confirm a *skipped* entry; check the change is in the audit log.

**Acceptance Scenarios**:

1. **Given** a patient with no recorded preferences, **Then** WhatsApp, SMS and e-mail show as allowed and marketing
   as not allowed.
2. **Given** a reminder queued for WhatsApp, **When** the patient's WhatsApp is switched off before it is sent,
   **Then** it is not sent on WhatsApp (the check happens at sending time).
3. **Given** a receptionist, **When** they change the preferences, **Then** the date of the change and who made it are
   recorded and audited.

---

### User Story 6 - Payment and follow-up messages (Priority: P2)

Patients with an overdue balance get a payment reminder a set number of days after the due date; when the clinic
turns it on, a patient also gets a message with the amount when an invoice is issued and still unpaid after a short
delay. A patient whose follow-up date has come and who has not booked it gets a follow-up message.

**Why this priority**: §13 triggers 4–6 and §22 step 21; unpaid balances and missed follow-ups are lost revenue and
lost care.

**Independent Test**: issue an invoice due 7 days ago with a patient balance and run the daily check — one payment
reminder with the outstanding balance; record a visit with a follow-up date of today and no booking — one follow-up
message; book the follow-up for another patient — none.

**Acceptance Scenarios**:

1. **Given** a patient with two overdue invoices, **Then** they get one payment reminder that day with their total
   outstanding balance (the patient's share only).
2. **Given** an invoice paid before the reminder time, **Then** no reminder is sent.
3. **Given** the invoice-issued message is on, **When** an invoice is issued and fully paid at the desk within the
   delay (default 60 minutes), **Then** no message is sent.
4. **Given** a follow-up date reached, **When** the patient already has a scheduled or confirmed appointment with the
   same doctor on or after the visit, **Then** no follow-up message is sent.
5. **Given** payment reminders, **Then** they are only sent in the send window, once per patient per day.

---

### User Story 7 - Staff notifications (Priority: P2)

The bell in the top bar shows, next to 021's alerts, stored notifications: a doctor learns that someone booked,
moved or cancelled one of their appointments; a receptionist learns that a message they sent finally failed; the
owner gets a daily summary of failed automatic messages. Each has a link; they can be marked read one by one or all
at once, and the unread count is always visible.

**Why this priority**: §13 Notification entity and phases.md "System notifications".

**Independent Test**: as a receptionist, book an appointment for doctor A; sign in as doctor A and see the
notification with a link to the appointment; mark it read and see the count drop.

**Acceptance Scenarios**:

1. **Given** a receptionist books, reschedules or cancels doctor A's appointment, **Then** doctor A gets one
   notification; when doctor A does it themself, none.
2. **Given** unread notifications, **When** the user marks all as read, **Then** the count shows 0 within a minute on
   every open tab.
3. **Given** a notification of another user, **When** a user tries to mark it read, **Then** it is refused as not
   found.
4. **Given** a notification's link, **When** it is opened, **Then** it goes to the related page and the notification
   is marked read.

---

### User Story 8 - WhatsApp delivery and read receipts (Priority: P3)

When the WhatsApp provider reports that a message was delivered or read (or failed later), the message's status and
times are updated, so staff can see that the patient actually saw the reminder.

**Why this priority**: part of "WhatsApp integration (basic)"; useful but the clinic can work without it.

**Independent Test**: send a WhatsApp message through the provider's test number, receive the provider's delivered
and read reports, and see *Delivered* then *Read* with times in the history; a report with a wrong signature is
rejected.

**Acceptance Scenarios**:

1. **Given** a sent WhatsApp message, **When** a valid delivered report arrives, **Then** it shows *Delivered* with
   the time; then *Read* with the time.
2. **Given** a report whose signature does not match the configured secret, **Then** it is rejected and nothing
   changes.
3. **Given** reports arriving out of order (read before delivered), **Then** the status never goes backwards.

### Edge Cases

- §21 #1 opted out of WhatsApp → next channel or skipped; #2 invalid number → failed, logged, no retry; #3 provider
  rate limit → queued with exponential backoff; #4 duplicate reminder → deduplicated (D8).
- Patient has no phone in the canonical form and no WhatsApp number → WhatsApp/SMS skipped (*no number*); no e-mail →
  e-mail skipped.
- The patient's number changes after a message was queued → the message keeps the recipient it was rendered with;
  *Resend* uses the new number.
- Appointment rescheduled (015: cancel + linked new appointment) → the old reminders are not sent; the new appointment
  gets a confirmation and reminders.
- Template edited after a message was queued → the queued message keeps the text it was rendered with.
- No active template for the trigger's type, channel and either language → *skipped — no template*.
- The patient's preferred language has no active template → the other language's template is used.
- Clock changes, two server processes, a restart during the sending → each message is sent at most once
  (deduplication key + per-message state).
- The provider accepted the message but the server crashed before recording it → on restart the message stays
  *queued* and is retried; providers that support it receive the message's id as an idempotency key.
- A deceased or inactive (soft-deleted) patient → no automated messages; manual sending refused.
- Placeholders with no value (no upcoming appointment for `{{appointment_date}}`) → manual: highlighted and refused;
  automated: the trigger only uses placeholders its type can fill (enforced when a template is saved).
- A message body longer than the channel allows (SMS 1 000 characters, WhatsApp 4 096) → refused when sending.
- A user's notifications when the user is deactivated → kept, not delivered anywhere else.

## Requirements *(mandatory)*

### Functional Requirements

**Templates (§13 MessageTemplate)**

- **FR-001**: Message Templates Write holders MUST be able to list, create, update, activate and deactivate templates
  of the organisation: name, type (appointment_reminder, appointment_confirmation, follow_up, payment_reminder,
  general, report), channel (whatsapp, sms, email), language (ar, en), subject (required for e-mail), body, optional
  approved WhatsApp template name (D9). Templates are never deleted.
- **FR-002**: Saving a template MUST refuse an unknown placeholder and a placeholder its type cannot fill, naming it;
  the template's variable list is derived from its body.
- **FR-003**: Every organisation MUST start with active Arabic and English templates for every type and channel the
  triggers use, plus a *general* template with `{{custom_message}}`; seeding never overwrites a clinic's edits.
- **FR-004**: Messages Send holders MUST be able to list active templates (to pick one when sending).

**Sending (§13 Message, rules 5–9)**

- **FR-005**: Messages Send holders MUST be able to send a message to a patient they can read: channel, template or
  free text, optional related appointment or invoice, optional custom text; the server renders the placeholders
  from the patient, branch, organisation and the related record, and refuses a body that still contains a
  placeholder.
- **FR-006**: A preview of the rendered message MUST be available before sending, showing the recipient, the channel's
  consent state and any unfilled placeholder.
- **FR-007**: A message MUST be stored as *queued* with its rendered subject and body, recipient, sender, template and
  related record, and sent in the background; the user is not kept waiting for the provider.
- **FR-008**: The recipient MUST be the patient's WhatsApp number (or phone) for WhatsApp, phone for SMS, e-mail for
  e-mail, in canonical international form using the branch country's dialling code (013); an invalid number fails the
  message at once (§21 #2).
- **FR-009**: Sending on a channel the patient opted out of MUST be refused (manual) or skipped (automated).
- **FR-010**: Manual sends MUST be rate-limited per user (30 a minute) and per patient (10 a day) (D10).
- **FR-011**: Temporary provider failures MUST be retried up to 3 times with exponential backoff; permanent failures
  (invalid recipient, refused content) MUST NOT be retried; the last error is stored (§13 rule 4, §21 #3).
- **FR-012**: A failed message MUST be resendable by a Messages Send holder; the new message links to the failed one.
- **FR-013**: Channels MUST be provided by drivers chosen by environment variables: WhatsApp (Meta WhatsApp Business
  Cloud API or a log driver), SMS (a generic HTTP gateway or a log driver), e-mail (SMTP via the existing mailer or a
  log driver), and *none* (channel not set up). The log driver marks messages sent and writes them to the server log
  (§22 "or logs it"). Under test a memory driver records them.

**Automation (§13 triggers, rules 1–2)**

- **FR-014**: The organisation MUST have automation settings: per trigger on/off and channel order; the 2-hour
  reminder; the invoice-issued delay (default 60 minutes); the overdue delay in days after the due date (default 7);
  the send window (default 08:00–21:00, branch time) (D4, D6). Message Templates Write holders change them.
- **FR-015**: *Appointment created* MUST queue a confirmation for a future appointment that is scheduled or
  confirmed; not for one created checked in or in the past.
- **FR-016**: The 24-hour and 2-hour reminders MUST be sent when their time is reached for appointments still
  scheduled or confirmed; reminders whose time had already passed when the appointment was booked are not sent.
- **FR-017**: *Invoice issued* MUST send, after the delay, a message with the invoice amount and outstanding balance
  only if the patient's share is still unpaid.
- **FR-018**: *Invoice overdue* MUST send, once per patient per day, a payment reminder with the patient's total
  outstanding balance when an invoice with a patient balance is the set number of days past its due date.
- **FR-019**: *Follow-up date reached* MUST send a follow-up message on the follow-up date of a completed visit with
  a follow-up needed, unless the patient has a scheduled or confirmed appointment with that doctor on or after the
  visit.
- **FR-020**: Each automated message MUST check, at sending time, the patient's consent per channel and try the
  trigger's channels in order; with none available it is recorded *skipped* with the reason (D7).
- **FR-021**: Automated messages MUST be deduplicated by patient + trigger + the date the message is about, and
  confirmations by appointment (D8), enforced by the database so concurrent schedulers cannot duplicate.
- **FR-022**: Automated messages due outside the send window MUST wait for the window if it opens before the event,
  else be skipped (D6).
- **FR-023**: The template MUST be chosen by type, channel and the patient's preferred language, falling back to the
  other language.

**History (§13 rule 6)**

- **FR-024**: `GET /patients/:id/messages` MUST list a patient's messages newest first with status, channel, type,
  template, sender (or *automatic*), recipient, times and error; Messages Read (doctors: own patients, payment texts
  hidden — D5).
- **FR-025**: `GET /messages` MUST list the branch's messages, filterable by date range, status, channel, type,
  automatic/manual and patient, paged; Messages Read full scope only.
- **FR-026**: The patient hub MUST have a *Messages* tab with the history and a *Message* action; the appointment
  dialog a *Send reminder* action; the invoice page and the patient's billing tab a *Send payment reminder* action;
  the follow-ups list a *Send follow-up message* action — each opening the send dialog pre-filled (rules §6a).

**Consent (§14 MarketingConsent — D1)**

- **FR-027**: `GET /patients/:id/consent` (Patients Read) MUST return the patient's WhatsApp, SMS, e-mail and
  marketing opt-ins, defaulting to on, on, on, off when none is recorded; `PUT` (Patients Update) records them with
  the date and the user; audited.
- **FR-028**: The patient's file MUST show and edit these preferences in one place, and the send dialog MUST show them.

**Notifications (§13 Notification, §6 rule 12)**

- **FR-029**: The system MUST create notifications for the events in D11, each with a title and body in the
  recipient's language, a type (appointment, payment, system, alert) and a link.
- **FR-030**: `GET /notifications` MUST list the caller's notifications (unread first, paged) with the unread count;
  `PUT /notifications/:id/read` and `PUT /notifications/read-all` mark them read; nobody can read or change another
  user's notifications.
- **FR-031**: The unread count MUST be cached per user for at most one minute and refreshed when notifications change.
- **FR-032**: The top bar's bell MUST show the derived alerts and the stored notifications together, with one count.
- **FR-033**: Read notifications older than 90 days MUST be removed by a background job.

**WhatsApp receipts**

- **FR-034**: A public webhook MUST accept the WhatsApp provider's verification handshake and status reports signed
  with the configured app secret, updating sent → delivered → read (never backwards) and failed with the reason.

**Permissions, audit, i18n**

- **FR-035**: Every route MUST be guarded per §20: Messages Read / Send; Message Templates Write (Owner, Admin) for
  templates and settings; Patients Read / Update for consent; notifications self-service.
- **FR-036**: Template and settings changes, consent changes, manual sends and resends MUST be audited; automated
  messages are recorded in the messages table (their own trail).
- **FR-037**: Every string MUST exist in English and Arabic; message bodies are the clinic's templates, written per
  language.

### Key Entities *(include if feature involves data)*

- **Message template** (organisation): name, type, channel, language, subject, body, variables, approved WhatsApp
  template name, active.
- **Message** (branch, patient): template, sender (none when automatic), channel, recipient, subject, body, status
  (queued, sent, delivered, read, failed, skipped), trigger, dedup key, attempts, provider message id, times (sent,
  delivered, read, failed), error, related record (appointment, invoice, encounter), resend-of link.
- **Notification** (user): title, body, type, read flag and time, link.
- **Automation settings** (organisation): per trigger on/off and channel order, 2-hour reminder, invoice delay,
  overdue days, send window.
- **Marketing consent** (patient, one per patient): WhatsApp, SMS, e-mail, marketing opt-ins, date, recorded by.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A receptionist sends a templated message from a patient's file in at most 3 clicks (Message → template
  → Send).
- **SC-002**: For 100 appointments booked more than 25 hours ahead for opted-in patients, exactly 100 confirmations and
  100 24-hour reminders are recorded, 0 duplicates, even with the scheduler run twice.
- **SC-003**: 95 % of reminders are sent within 5 minutes of their due time (inside the send window).
- **SC-004**: 0 messages are sent on a channel the patient opted out of at sending time.
- **SC-005**: A failed message is attempted at most 4 times in total; an invalid number is attempted once.
- **SC-006**: Every §21 Communication edge case has an automated test.
- **SC-007**: The unread count reflects a new notification or a read within 1 minute.

## Assumptions

- The clinic is in a WhatsApp-first market (Saudi Arabia); WhatsApp is the first channel, SMS the fallback, e-mail
  for invoices.
- One WhatsApp sender number, one SMS sender and one e-mail sender per installation (environment variables), not per
  branch.
- Times of automated messages use the branch's time zone (`Asia/Riyadh` by default).
- The patient's preferred language decides the template language.
- Message history is kept as long as the patient record (part of the clinical file); notifications are kept 90 days
  once read.
- Development and tests never call real providers: development uses the log drivers, tests a memory driver.
