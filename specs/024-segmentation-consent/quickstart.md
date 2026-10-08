# Quickstart: Patient Segmentation and Marketing Consent (024)

Validation walk for the owner (and the agent's browser walk). English and Arabic; roles Owner, Admin, Receptionist,
Doctor. Contracts: [endpoints](./contracts/endpoints.md), [UI](./contracts/ui.md); data: [data-model](./data-model.md).

## Prerequisites

```powershell
docker compose up -d
cd server; npm run prisma:deploy; npm run seed      # seeds the Marketing templates for every organisation
# server/.env (development): WHATSAPP_PROVIDER=log  SMS_PROVIDER=log  EMAIL_PROVIDER=log
# optional: CAMPAIGN_RATE_PER_MINUTE=60  SMS_MARKETING_SENDER=AD-Clinic
npm run dev                                          # API + message worker + communication tick + campaign tick
cd ../client; npm run dev
```

Seed or register at least 8 active patients P1–P8 with varied gender, birth dates, cities (*Riyadh*, *riyadh *,
*Jeddah*), tags (*VIP*), visits (P1 none; P2 last visit 200 days ago; P3 last week), one with an unpaid invoice (P4),
one inactive patient P9 that would match everything. Give P2, P4, P5 marketing consent (P5 with WhatsApp off).

## Walk

1. **Consent at registration (Receptionist)** — *Register patient*: the communication choices show WhatsApp, SMS,
   e-mail on and *Marketing messages* off. Tick marketing → method *In person* pre-selected → *Register* (1 extra
   click). The hub's *Messages* tab shows *Agreed in person on <today> — <you>*; the audit log has the consent change.
2. **Consent method (Receptionist)** — on P6's *Messages* tab switch marketing on, choose *By phone*; switch it off →
   *Withdrawn by phone on …*. Assistant / Doctor: read-only.
3. **Builder (Owner)** — sidebar *Marketing → Segments* → *New segment* (2 clicks). Preset *Recall due*: the count and
   sample appear within 2 s (SC-001). Add *city in Riyadh* — picked from the known values; *riyadh * patients match.
   Switch *all / any* and see the count change. Add a bad value (age "abc" is impossible in the number box; try
   *between 50 and 20*) → the row shows the error and no request is sent. P9 (inactive) never appears.
4. **Save (Owner)** — name *Recall due — 6 months* → *Save*: 3 clicks from the list with the preset (record the count).
   Save another as *recall due — 6 MONTHS* → refused (name taken). The list shows the conditions in words, the count
   and *counted just now*.
5. **Reopen** — register a new patient matching the segment, reopen it: the count includes them (rule 4).
6. **Export (Owner)** — *Export*: 1 click; open the file in Excel — Arabic names readable, headers in the current
   language, row count = the segment's count (SC-008). Tick *Only patients who agreed to marketing* → only those rows.
   A patient named `=1+1` shows as text. Audit log: *export* entry with the row count.
7. **Campaign (Owner)** — on the saved segment *Send campaign* → WhatsApp and the Arabic and English Marketing
   templates pre-selected → type the offer → the audience line says how many receive it and why the others are
   excluded (no marketing consent, WhatsApp opted out for P5) → the samples end with the opt-out line → **Send to N
   patients**: 2 clicks + typing (SC-004). Within a minute (inside the marketing window) the campaign page shows the
   messages *Sent*; each recipient's *Messages* tab shows the message with *Campaign: …*.
8. **Daily limit** — send a second campaign today to an overlapping segment → the shared patients are excluded as
   *already contacted today* (SC-003).
9. **Window** — set the marketing window to end one minute from now; schedule a campaign for later today → nothing is
   released outside the window; restore 09:00–21:00 → released at the next tick. For the agent: `npx tsx
   scripts/campaign-tick.ts --at "<ISO>"` runs one campaign tick at a given time.
10. **Withdrawal at sending time** — create a campaign for later, then switch P2's marketing off → P2 is excluded at the
    start; for a queued message switched off before the worker runs → *Skipped — marketing consent withdrawn*
    (SC-002).
11. **Cancel** — schedule a campaign for tomorrow, *Cancel campaign* → confirm → *Cancelled*; nothing is sent.
12. **Completion notification** — after step 7 the Owner's bell has one *Campaign finished* notification with the
    totals; a failed campaign message (give a recipient an invalid number before the start) does not notify anyone by
    itself, and its row in the patient's *Messages* tab and on the *Messages* page offers no *Resend* (FR-033).
13. **Stop reply (agent)** — post a signed WhatsApp webhook payload with an incoming text "STOP" from P4's number
    (quickstart of 023 for signing with `WHATSAPP_APP_SECRET`) → P4's *Messages* tab shows *Stopped by WhatsApp reply
    on …*; a text "cancel my appointment" changes nothing (SC-007).
14. **Templates** — *Communication*: the six Marketing templates exist; a Marketing template with `{{invoice_amount}}` is
    refused. The patient *Message* dialog lists no Marketing template; the API refuses one (422).
15. **Permissions** — Receptionist: no *Marketing* section, `/marketing/segments` redirects to the dashboard, the API
    refuses `POST /segments/preview` (403). Doctor and Accountant: the same.
16. **Arabic** — repeat 3, 6, 7 and 13 in Arabic: RTL layout, Arabic condition descriptions, exclusion reasons, export
    headers, Arabic opt-out line in Arabic messages.

## Automated checks

`cd server; npm test -- --runInBand` (segment suites: filter fixture parity, evaluation per field/operator, saved
segments, options, export + formula guard + audit; campaign suites: state machine, dry run and create refusals, runner
start / release / window / rate / daily limit / dedup under two concurrent ticks / complete / system cancel, worker
skips, cancel, notifications, stop replies, consent method; §20 replay and auth CONTRACT; §21 Segmentation #1–#14) ·
`npm run lint` · `npm run build`; `cd client; npm test; npm run lint; npm run build`. One server Jest run at a time.
