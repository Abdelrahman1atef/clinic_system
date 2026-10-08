# Quickstart: Communication Center (023)

Validation walk for the owner (and the agent's browser walk). English and Arabic; roles Owner, Receptionist,
Doctor, Assistant, Accountant.

## Prerequisites

```powershell
docker compose up -d
cd server; npm run prisma:deploy; npm run seed      # seeds default templates + automations for every organisation
# server/.env (development): WHATSAPP_PROVIDER=log  SMS_PROVIDER=log  EMAIL_PROVIDER=log
npm run dev                                          # API + the messages worker + the communication tick (every minute)
cd ../client; npm run dev
```

The log providers mark messages *Sent* and write `[message] whatsapp → +9665…: …` lines to the server log.
To test the WhatsApp provider for real, set `WHATSAPP_PROVIDER=meta` with a Meta test number's token, phone number
id, app secret and verify token, and point the app's webhook at `<public url>/api/v1/webhooks/whatsapp`.

## Walk

1. **Templates (Owner)** — *Communication* in the sidebar. Arabic and English defaults exist for confirmation,
   reminder, follow-up, payment reminder (WhatsApp, SMS; payment also e-mail) and general. Edit the Arabic
   reminder: insert *Doctor name* with its chip, save. Try `{{invoice_amount}}` in a reminder → refused naming the
   placeholder. An e-mail template without a subject → refused.
2. **Automation (Owner)** — the six triggers show their defaults (confirmation, 24 h, overdue 7 days, follow-up on;
   2 h and invoice issued off). Channel status shows *Development log* for all three. Change the window to
   08:00–21:00 (default) and save.
3. **Manual message (Receptionist)** — open patient P1 (Arabic speaker, WhatsApp number). *Message* → the Arabic
   general template is pre-selected → type a custom text → *Send*: 3 clicks (SC-001). The *Messages* tab shows it
   *Queued* then *Sent* (refresh), sender = you. The server log has the line.
4. **Context sends** — from P1's next appointment: *Send reminder* → date, time and doctor filled → *Send* (2 clicks).
   From an issued invoice with a balance: *Send payment reminder* → amount and balance filled. From *Follow-ups*:
   *Send follow-up message*.
5. **Unfilled placeholder** — from the hub (no invoice), choose a template with `{{appointment_date}}` for a patient
   without a future appointment → the placeholder is highlighted, *Send* disabled.
6. **Consent** — P1's *Messages* tab: switch WhatsApp off → the send dialog disables WhatsApp (*Opted out*), offers
   SMS. Switch SMS off too → only e-mail (if any). Audit log shows the consent change.
7. **Automatic confirmation** — book P2 for the day after tomorrow at 10:00. Within a minute P2's history shows a
   confirmation *Sent* (automatic). Book P3 checked in (walk-in) → no confirmation.
8. **24-hour reminder** — for the agent: run `cd server; npx tsx scripts/communication-tick.ts --at "<appointment − 24h>"`
   (runs the tick at a given time) → one reminder; run it again → still one (dedup, SC-002). Cancel P4's appointment,
   tick at its reminder time → none.
9. **Opt-out fallback** — P5 with WhatsApp off, SMS on: book → confirmation by SMS. Both off → *Skipped — opted out*
   row.
10. **Send window** — tick at 22:30 for a reminder due then → nothing; tick at 08:00 next morning → sent if still
    within its period.
11. **Overdue** — issue an invoice due 7 days ago for P6 (patient balance) → tick at 08:00 → one payment reminder with
    the outstanding balance; tick again → none.
12. **Follow-up** — complete a visit for P7 with follow-up today, no booking → tick → follow-up message; P8 with a
    booked follow-up → none.
13. **Failures** — give P9 the phone `123` → the send dialog disables SMS / WhatsApp (*Number or address not valid*;
    a manual send is refused before it is queued). An automatic message to that number → *Failed — invalid number*,
    1 attempt. Fix the number → *Resend* on the failed row → new message *Sent*, linked.
14. **Messages page (Receptionist)** — filter *Failed* → P9's first message; filter *Automatic* → the confirmations.
    As the Doctor: no *Messages* page; on own patient's hub the tab shows history with payment texts hidden; on
    another doctor's patient → empty explained state. Assistant and Accountant: no *Message* button, no tab.
15. **Notifications** — as the Receptionist, book and then cancel an appointment for Doctor A → sign in as Doctor A →
    bell count +2, both listed with links; open one → read; *Mark all as read* → 0 (SC-007). Doctor A books their own
    appointment → no notification.
16. **Arabic** — repeat 3, 6 and 15 in Arabic: RTL layout, Arabic statuses and reasons, Arabic notification texts,
    Arabic message bodies with Gregorian dates.

## Automated checks

`cd server; npm test` (communication suites: templates, rendering + fixture parity, send, consent, automation tick
per trigger with a fixed clock, dedup under concurrency, window, retries/backoff classification, resend, webhook
signature and ordering, notifications, §20 replay, §21 #1–#12) · `npm run lint` · `npm run build`;
`cd client; npm test; npm run lint; npm run build`.
