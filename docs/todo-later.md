# To do later (owner)

Open items after feature 064 (the backlog 001–041 was merged by 2026-10-24; 042–064 followed, all merged by 2026-11-09). Tick a line when done; delete the
file's finished sections when empty. Source of detail: `docs/agents/claude-queue-done.md` (the old hand-offs are in `docs/archive/status-report-2026-11.md`) and each
feature's `specs/NNN-*/quickstart.md`; the commands only you run are in `docs/owner-actions.md`.

## New clinic provisioning

- [ ] **Give every new clinic the complete starter dataset.** Inventory the approved bilingual defaults for roles, service and clinical catalogs, templates, and settings. Use one shared, repeatable seed for operator provisioning, verified signup, and bootstrap, applying the clinic’s country and specialty defaults. Test each creation path against the same expected dataset and verify that retrying preserves customizations and creates no duplicates. Start each clinic with its own empty patient, visit, treatment-plan, and financial history.

## Clinic Owner follow-ups for the planned Accounting & Profitability workspace

These are recommended setup tasks for each clinic Owner. Show applicable items in the workspace, with the option to return later. Keep them outside the required clinic-readiness checklist. The Owner can activate the workspace and staff can continue appointments, visits, invoicing, collections, and other accounting work with these tasks pending.

- [ ] **Advance payments.** If the clinic accepts deposits, confirm with its accountant which jurisdiction applies, when tax is due, and which receipt or advance invoice to issue.
- [ ] **Month-end corrections.** With the accountant, identify the reporting framework and document when a late item belongs in the open month and when a material error warrants revising an approved period. Review the policy when a correction needs that judgment.
- [ ] **Insurer denials.** For each payer the clinic uses, record the contract terms and evidence permitting a denied amount to be charged to the patient. Leave an undecided amount in insurer review.
- [ ] **Doctor compensation.** For each doctor whose pay the workspace will calculate, enter the signed terms, effective date, fixed or percentage basis, eligible payer amounts, and treatment of discounts and refunds. A clinic that records approved payroll externally can skip automated compensation setup.

**Acceptance for the planned workspace.** A clinic can leave all four tasks pending and use the workspace. Skip tasks for unused workflows. When a specific transaction needs a missing policy, save it for review and identify the missing detail on that transaction. Show affected results as provisional until the underlying amounts are resolved. Completing these reminders is optional for month-end close; the close checks the actual balances, unresolved items, and approvals.

## YOUR ONE CHECKLIST — everything only you can do (2026-10-31)

This is the plan you approved on 2026-10-31 (`docs/audits/2026-10-25-production-readiness/17-finish-plan-2026-10-31.md`).
The agents finish all the engineering. This list is everything that needs you, an outside party or a paid service, so you can
do it in one go. The detailed rows (L-, S-, P-, F-, C-, O- ids) are further down this file and in `10-owner-signoffs.md`.
When every pilot row is signed and K1/K2 are recorded, the audit decision moves from NO-GO to CONDITIONAL GO.

### 1. Decide (only these four)

- [ ] **Hosting provider and region**, including where the backup copy is kept (L-2), with counsel. Options and prices:
      `docs/operations/hosting.md`.
- [ ] **Payment provider (D7)** for charging clinics, and the subscription **prices (D4)**.
- [x] **Automatic tests on GitHub (CI):** decided 2026-11-01 — the repository **stays private** and CI stays off for now. Testing
      continues on this computer. To speed up later, either allow paid Actions minutes (about $50–100 for the month that
      finishes the plan, with a spending limit) and say "enable CI", or rent a server that runs the tests (it can also be
      the staging server).
- [ ] **Prescriptions phase 2 (sending to pharmacies)** stays on hold until you have the pharmacy data: full drug information and
      prices (your words: "keep the preseciptions phase 2 not now until get the data of pharmacy").

### 2. Get from outside parties (and where each value goes)

- [ ] **Lawyer:**
      - L-1 lawful basis + data processing agreement with the pilot clinic;
      - L-4 retention periods (sets `TENANT_RETENTION_DAYS`);
      - L-8 breach contact;
      - L-7 the public site's backup wording;
      - the PDPL wording.
- [ ] **ZATCA (Saudi tax authority):**
      - the platform's own e-invoicing onboarding (production certificate; `EINVOICE_PROVIDER`, `SELLER_*`);
      - the **pilot clinic's VAT number** and its **FATOORA one-time code** for the clinic e-invoicing screen the agents are
        building (Saudi Phase 2 now covers every VAT-registered business above SAR 375,000, and above SAR 187,500 from
        February 2027).
- [ ] **Accountant:** F-5 check the clinic's VAT settings; F-8 who may give discounts and the maximum discount.
- [ ] **Meta (WhatsApp):** business verification, the WhatsApp number, approved message template names (MSG-05), the four
      `META_*` values.
- [ ] **SMS provider:** sender names, including one for promotions (C6-11).
- [ ] **Email:** a sending service with SPF/DKIM/DMARC set on your domain (`SMTP_HOST` …) — without it password resets and
      invitations are never sent.
- [ ] **Backup storage:** a bucket with Object Lock or versioning (S-3), the off-site copy (`BACKUP_REMOTE`), and your choice on
      encrypting documents in the backup (S-4).
- [ ] **Monitoring:**
      - an outside uptime monitor on `https://<domain>/health/ready`;
      - a dead-man's-switch URL (`BACKUP_HEARTBEAT_URL`);
      - the paging webhook (`GRAFANA_ALERT_WEBHOOK_URL`);
      - optionally an error-tracking DSN.
- [ ] **A licensed clinician:** review C-1 … C-6 (tooth notation, alerts, the catalogue, gum staging, suggestions), the wording of
      the biopsy "patient told" rule, and the dermatology catalogue.

### 3. Do yourself (an agent can sit beside you)

- [ ] S-1 / S-2 the backup key with two custodians, and a separate copy of the platform master key.
- [ ] S-9 the allowed IP list (space-separated), two platform owners, passkeys; S-10 the clinic's Owner and Admins set up their
      second factor.
- [ ] Drill K1 (restore on a separate server) and drill K2 (stop the API, a phone gets paged).
- [ ] A staging server for one full browser test run (TST-01).
- [ ] Walks on real devices: the hall TV, a WhatsApp STOP from a real phone, a clinic in a three-decimal currency.
- [ ] The pilot itself: O-1 clinic set-up, O-2 patient import, O-3 staff training, O-4 the manual acceptance run, O-5 support
      contacts, O-6 exit criteria — then sign `10-owner-signoffs.md`.

## Final walk 2026-10-23 — open findings (`docs/walks/final-walk.md` §6)

- [x] **F-004 (spec gap, decide)** — the cohort export (US-OWN-05, §10 X2) ignores the data set: build the chart / perio *(done in `9c5d5784` + `386a579e` (merge `08a4ba90`): the export carries chart, perio and stability content; not walked in a browser; checked 2026-11-06)*
      content, or narrow the spec.
- [x] **F-005 (spec gap)** — microbiology samples cannot be edited or deleted in the UI (§10 P23; the API can). *(done in `be36c935` (merge `08a4ba90`); checked 2026-11-06)*
- [x] **Client bundle at 266.9 / 267 KB (decide)** — after 039 + 040 the first download is 0.1 KB under the budget *(done in `4c2ed619` (lazy routes); the first download is 253.0 / 267 KB on 2026-11-06; checked 2026-11-06)*
      (`client/scripts/check-bundle-size.mjs`). Either raise the budget (e.g. 275 KB) or have the next client feature move
      something out of the main chunk first (the dashboard / Today card code is the largest recent growth).
- [ ] **Clinic currency after invoicing (decide)** — the currency is now chosen in Billing settings (MVP v1.37 §12 rule 34) but
      locks at the first issued invoice or payment, because invoices carry no currency of their own. If a clinic must switch
      later (e.g. a mistake found after go-live), add a per-invoice currency snapshot first (H4 — owner first).
- [ ] **Walk-in check-in at any hour (owner 2026-10-23, eaa6bbf)** — confirm: a walk-in is booked at the clinic's current
      minute even after hours / on holidays, and an overlap with a booking is only a warning.
- [ ] **Multi-tooth entries (owner request 2026-10-23, 61856e1)** — confirm the rules: one procedure / planned item per tooth,
      the same price each, surfaces applied per tooth (occlusal ↔ incisal by tooth), a planned-item link only on the first tooth,
      editing stays one tooth.
- [ ] **F-007** — your local `server/.env` connects the API as the database superuser, so row-level security is off in
      development: point `DATABASE_URL` at `clinic_app` (see `server/.env.example`) and run `npm run db:roles`.
- [ ] **Assistants' dashboard** — an assistant sees only appointments where she is the provider (§20 note a), so her
      dashboard and waiting room are empty: keep, or give assistants the branch's appointments?
- [ ] **F-013** — the Today card shows the visit category (*New consultation*) and the booked type (*Follow-up*)
      together: show one, or label the type *Booked as*?
- [ ] **F-020** — the sticky visit header takes about 240 px at laptop heights: collapse the intake / appointment rows
      when scrolling?
- [ ] **F-026** — audit log descriptions are technical strings with ids: write readable descriptions?
- [x] Small UI items left open: F-009 (duplicate warning out of view), F-012 (booking
      patient search not as-you-type), F-014 (ISO date in the appointment dialog), F-016 (demo has no follow-ups),
      F-019 (perio exam type default), F-021 (console specialty checkboxes not labelled), F-022 (English note in the
      Arabic console), F-024 (toast over *Complete visit*), F-035 (invoice list
      ignores `?status=`). Each is Lane 1 for Codex (`AGENTS.md` §0). *(F-009 sticky duplicate warning, F-016 follow-ups in the demo, F-021 pinned by a kit Checkbox test (the kit Checkbox wraps its input in the label), F-022 system sentences translated in the console, F-024 the follow-up status beside Save instead of a toast - all on `chore/small-batch`; F-012 `3c261bf7`, F-014 `890a0b2b`, F-019 `d12d4060`, F-035 `a14b69b5` were already on master; checked 2026-11-06)*
- [ ] Browser checks the agent left to you: the security rows of `docs/walks/final-walk.md` §5 marked ⏭ (support
      session, suspended clinic, other tabs, sign out of all devices, lockout, Owner second factor, console step-up,
      renamed upload, realms, CSP/HSTS on the production-like stack, proof of work, rate limits), and the stories marked
      ⏭ in §4 when you want to see them yourself.

## Project audit 2026-10-19 — your decisions and checks (`docs/audits/2026-10-19-project-audit.md`)

- [ ] **Documents in backups (AUD-10)**: they are mirrored to the backup remote unencrypted, while the runbook promises
  the server cannot read backups. Choose: encrypt each file with `age` (recommended — keeps that promise) or require an
  rclone `crypt` remote (a symmetric key then lives on the server).
  **Implemented as per-file `age` in T071-01** (`deploy/backup/backup.sh` encrypts every document to `<path>.age` and fails
  the run if the target holds anything else; `restore-documents.sh` decrypts them back). Left open until the owner confirms
  this is the decision he wants — if he prefers an rclone `crypt` remote, the script's per-file loop goes and the remote changes.
- [x] **Work added to a reopened visit after its invoice was issued (A8-2)**: today it is never billed nor flagged.
  Choose: show such visits as *unbilled work* in *Visits to invoice* (recommended first step) and/or create a
  supplementary draft (needs a spec rule and an index change). — *Answered 2026-10-28 (decision D3b): a supplementary
  draft (MVP v1.50 §12 rule 39, one draft per visit), built by 052 on `052-bill-handoff` — see the 052 block below.*
- [x] **Three-decimal currencies** (KWD, BHD, OMR, JOD): money is two-decimal everywhere — confirm the pilot countries *(done by feature 045 (`cca6cc4f`, `server/src/shared/currency-units.ts`, migration `20261027100000_money_three_decimals`): money is in the currency's own digits; checked 2026-11-06)*
  or plan the change.
- [ ] **Behaviour changes to tell staff**: Admins can no longer edit Owners; doctors and assistants see the whole patient
  on the hub (other providers' visits listed, not opened); Accountants lose appointments on the hub; a payment for the
  clinic in progress answers "try again in a minute"; console dates are day-first; the perio assessment may suggest
  nothing and name the missing input.
- [x] **Check-in and no-show on another day (W-05)** — answered 2026-10-27 (feature 046, MVP v1.44 §8 rules 28–29): an early
  arrival is checked in after a warning and moves to today, paid before the visit; a no-show before its time asks first and
  can be undone (the count lowered).
- [x] **Messages without a branch phone (W-13)**: a clinic whose branch has no phone cannot send manual messages (the
  default templates end with the phone). Self-service clinics now get the sign-up mobile (W-18); for the others set
  the phone in **Branch settings**. Decide whether the send dialog should explain and link it, and whether `bootstrap`
  should ask for it. *(decided: no send-dialog hint and no `bootstrap` prompt - the message render already falls back to the organisation's phone when the branch has none (`643cb3cd`, `message.render.ts:64`); checked 2026-11-06)*
- [ ] **Clinics created with `bootstrap` before 2026-10-20 (W-09)**: they have no specialty, so the dental and perio
  charts are read-only. Console → the clinic → **Edit specialties** → Dentistry (once per clinic). New ones are fixed.
- [ ] **Publish a plan** before go-live: a fresh database has every plan hidden, so clinics see "No plans are available"
  until a plan is shown on the public site (console → Plans, after the prices are set — D4).
- [ ] **Not run by the agent**: the Playwright end-to-end run and the CI backup drill with the fixed environments (need
  Docker and memory); the parts of the live walk listed as not walked in the audit's section F (campaigns, support
  sessions, some console pages, the tour and demo booking).

## Dev environment (your machine)

- [ ] Point `server/.env` `DATABASE_URL` at `clinic_app` (`postgresql://clinic_app:${DB_APP_PASSWORD}@…`), keep `DATABASE_BYPASS_URL`
  and `DATABASE_MIGRATION_URL`, define the `DB_*_PASSWORD` lines **above** the URLs, run `npm run db:roles`.
- [ ] Dev database `clinic_system` has not had the 028 migrations and has a stale checksum for
  `20261014100100_commerce_growth`: reset it (`prisma migrate reset`, wipes it) or repair by hand — then `npm run prisma:deploy`,
  `npm run db:roles`, `npm run seed`.
- [ ] Drop the throwaway database `clinic_system_dev028` when no longer needed
  (`docker exec clinic_postgres psql -U postgres -c "DROP DATABASE clinic_system_dev028"`).
- [ ] Fill `SUPPORT_PHONE`, `SUPPORT_WHATSAPP`, `SUPPORT_EMAIL` in `server/.env` (the plan-limit message shows "contact support: —" while empty).

## Manual walks not done by the agent (quickstart)

- [ ] **Passkeys on a real device** — My account → Passkeys → add two, *Passkey required* on, sign in with a passkey, sign in with a
  code (recorded as recovery, e-mail received). The server side is verified with a software authenticator.
- [ ] **Support-session tab in the browser** — console → clinic → *Start session* → *Open* → clinic tab shows the banner, a save is
  refused, the Owner sees it on *Support access* and in the bell, the Owner ends it → the tab says "session ended".
  Also the full-access approval from the Owner's bell.
- [ ] **Clinic Owner second-factor screens** — QR, code, recovery codes, forgot-password → reset → code asked.
- [ ] **Messages cap with a real channel** — reminders on the clinic's own WhatsApp still go out (counted); the 110 % rule on the shared channel.
- [ ] **Playwright end-to-end run** — `cd e2e; npx playwright test` (needs the docker stack of built images): it runs in the Phase 6 retest; `support-session.spec.ts` and `entitlements.spec.ts` are the two specs to confirm in that run.
- [ ] Console in Arabic **and** English walk (plans, features, leads, announcements).

## 041 waiting-room table follow-ups (owner)

- [ ] Walk the table with the front-desk tester: tickets, the actions column, *Call patient*, *Fee taken by* (with two
  people taking parts of one fee), the *Table / Cards* switch, phone width — Arabic and English.
- [ ] Choose each branch's call mode (Branch settings → *Calling patients*): *Table only* for a doctor alone, *Table and
  sound*, or *Table, sound and waiting-hall screen*.
- [ ] For the screen mode: which TV / browser in the hall; *Hall screens → Add screen* in Branch settings, open the link
  on the TV (044: no staff account stays signed in there any more); try *Start* and the chime there.
- [ ] Staff codes: give the receptionists, assistants and doctors an *Employee number* (Users) so *Checked in by* and
  *Fee taken by* show it.

## 040 text suggestions follow-ups (owner decisions)

Built (MVP v1.36 §3): a *Suggestions* button on every long text field, clinic-wide and personal suggestions in both
languages, *Administration → Text suggestions*, a bilingual starter set per clinic. Please review:

- [ ] **Starter wording** — the 100 sentence pairs (200 rows) in `server/src/modules/text-suggestion/text-suggestion.seed.ts` are
  general dental phrases written by the agent; read them in Arabic and English (or ask the tester) and change any on the
  admin page — an edited or deleted starter sentence is never written back.
- [ ] **Fields left without the button** — the template editor, campaign copy, service and segment descriptions, the
  data-request register and the periodontal grid's per-tooth note popover (plan.md *Skipped*); say if any should have it.
- [x] **Kinds of field** — fourteen fixed kinds (no `patient_notes`: the patient record has no free-text field today;
  `billing_notes` added for invoice/payment notes and billing reasons). A new kind is a small code change. *(accepted; checked 2026-11-06)*
- [ ] **Walk** — `specs/040-text-suggestions/quickstart.md` scenarios 1–6 in Arabic and English.

## Queued features

All queued features are merged — see `phases.md`.

## 038 dermatology module follow-ups (owner decisions)

Built (MVP v1.34 §27): the second specialty as a *beta* module — a body map of skin lesions (BAD body sites), dated
observations with ABCDE warning signs and a manual concern flag, photographs (patient documents) with side-by-side
compare behind a three-choice photo consent, biopsies tracked until the patient is told (follow-up list + overdue alert),
procedure settings for laser / cryotherapy / injections, courses on treatment plans, a bilingual lesion summary and
consent form. Clarifications were auto-answered (spec *Clarifications*) — please review:

- [ ] **The specialty choice itself** — dermatology was picked by fit with the core (PRODUCT_VISION §7.3) because no
  pilot demand exists yet. After the pilot, score the requested specialties in the console's *Demand* view; another
  specialty can follow the same pattern (module + seeder + tables).
- [ ] **Clinical review of the starter catalogue** — ~80 entries (ICD-10-CM L00–L99, skin infections incl. cutaneous
  leishmaniasis, skin neoplasms for biopsy results, symptoms and signs) and 16 starter services (`derm.seed.ts`). Not
  clinically signed (like D18 for dental).
- [ ] **Coverage wording and the public page** — the five coverage lines and the summary on the dermatology entry
  (console → *Specialties*); the site shows *Early access*.
- [ ] **Plans and prices** — every plan carries the dermatology module as a placeholder; the specialty is what turns
  it on. Decide whether it is a paid add-on (D4).
- [ ] **Design partners and the move to *available*** — give the specialty to one or two partner clinics (console →
  clinic → *Specialties*), walk quickstart scenarios 1–8 with them, then move the entry to *available* so sign-up offers it.
- [ ] Walk in a browser, both languages: give a test clinic Dermatology → patient → *Skin* tab → place a lesion, add an
  observation and two photographs (consent prompt), compare, record a biopsy → follow-up list → result → patient told;
  laser course on a plan and settings in the procedure dialog; print the lesion summary and the consent form.

## 035 identity and memberships follow-ups (owner decisions)

Built (MVP v1.31 §6 rules 28–33): one sign-in per person, a membership per clinic, the clinic chooser, *Switch clinic*,
invitations of a person who already has an account, the person's own sign-in e-mail, the console's shared-factor reset.
Clarifications were auto-answered (spec *Clarifications*) — please review:

- [ ] **Who may belong to several clinics** — today anyone a second clinic invites. Restrict per plan? (placeholder)
- [ ] **Sign-in e-mail changes** — the person changes it with their password; a clinic only while the person has no other
  clinic. Keep this rule? (placeholder)
- [ ] **Shared second factor** — only platform support resets it (after the identity check). OK, or let the person's
  *primary* clinic do it?
- [ ] **New clinic for an existing person** — the public sign-up still answers *sign in instead* for a known e-mail;
  creating a second clinic while signed in is not built (decide if wanted).
- [ ] **Clean-up migration** — drop the old sign-in columns on `users` after the pilot (they are unread since 035; the
  rollback script needs them until then).
- [ ] **Deploy step** — run `node dist/cli/identity-check.js` before and after the deploy (docs/operations/identity.md).
- [ ] **Manual walk** — two clinics, one doctor: invite with an existing account, accept, last-used clinic, *Switch
  clinic*, the chooser, password change signs out both, the console's *Staff search* people list — in both languages.

## 039 payment before the waiting room (owner decisions of 2026-10-23)

- [ ] **Confirm the default ON** (also go-live checklist E8, DOC-02) — every clinic, existing ones included, now collects the consultation before the
  waiting room (*Billing settings → Payment before the waiting room*, amount *Full patient share*). A clinic with a
  consultation fee above 0 sees its checked-in patients wait at the desk (*Awaiting payment*) until paid or let in. Say if
  existing clinics should start with it off instead (a one-line data step), or if the default amount should be *Any payment*.
- [ ] **Walk it** (`specs/039-payment-before-waiting-room/quickstart.md`): *Check in* → *At the desk — awaiting payment*
  → *Take payment* → *Waiting*; a part payment under *Full patient share*; *Let in without payment* with a reason (then
  *Admin → Audit log*); the walk-in dialog with the locked box; the doctor's view (no *Start visit* while awaiting).
- [ ] **Tell the desk** — a patient who cannot pay is *let in* with a reason, or marked *No-show* if they leave; a
  refund after admission does not move the patient back.

## 053 prescriptions, phases 1a and 1b (owner — clinic feedback and your decisions of 2026-10-28)

Merged 2026-10-29 (MVP v1.51 §28, phases 1a and 1b) after the combined 045–053 gate (`docs/archive/status-report-2026-11.md` *053*
hand-offs).

- [ ] **Clinical review before release (blocking for real patients)** — a named clinician (dentist or clinical pharmacist)
  reviews and signs off: the 30 seeded drugs (`server/src/modules/drug-catalog/drug-catalog.seed.ts` — strengths, default
  dose / frequency / days, Arabic and English directions, adult daily maximum, minimum age, pregnancy advice, safety
  classes), the safety table (`server/src/shared/prescription-safety.ts` — allergy groups and cross-reactions, condition and
  medicine terms in Arabic and English, interactions, condition rules, severities) and the quantity rule
  (`server/src/shared/dose.ts`). Until then keep the module off with the console's global flag `core.prescriptions`
  (*Feature flags*), or on for your own clinic only with a per-clinic override.
- [ ] **Print fields per country** — confirm with the clinician what a Saudi (MOH / SCFHS) and an Egyptian prescription
  must carry beyond the A5 layout (clinic licence, prescriber licence, national ID line, stamp box, validity days); the print
  is `client/src/reports/PrescriptionReport.tsx`.
- [ ] **Packaging and price** — the module is on every plan (owner decision); decide whether a later plan change moves it.
- [ ] **Licences** — add your licence number (Administration → Users → staff details) and the clinic's licence and paper
  size (Administration → Organisation) before the first issue; issuing without a licence is refused.
- [x] **e2e journey (T021)** — run on the built stack 2026-11-09: `e2e/prescriptions.spec.ts` passes in the chain, and the Arabic print is in `e2e/prescriptions-speed.spec.ts` (merged).
- [ ] **Walk with the dentist** (`specs/053-prescriptions/quickstart.md`): open a visit → *Prescribe* on a diagnosis → pick
  a most-used drug → *Issue and print* (3 clicks after the section); a patient with a penicillin allergy → *Issue anyway* with
  a reason (then *Admin → Audit log*); *Correct* and *Cancel*; the Arabic A5 print and its QR; *Administration → Drug
  list* add / edit / switch off; the timeline entry.

Phase 1b:

- [ ] **Clinical review of the sets and the child doses (blocking for real patients, with the review above)** — the six
  starter sets (`server/src/modules/prescription-set/prescription-set.seed.ts`: *After extraction*, *Dental abscess*,
  *Dental abscess — penicillin allergy*, *Pericoronitis*, *Dry socket*, *Child — after extraction*), their drugs and their
  ICD-10 codes (K04.6, K04.7, K05.5 for the abscess sets, K10.3 for dry socket; *Pericoronitis* has no code until the
  reviewer names one); the paediatric mg/kg ranges, daily maxima and single-dose caps of the seeded suspensions and the
  starting-dose rule (`defaultMgPerKg` in `server/src/shared/dose.ts`: the top of the per-dose range, never above the
  daily maximum spread over the day's doses — the reviewer may prefer the middle of the range); the child warnings
  (`weight_missing` / `weight_stale` after 30 days, `paed_dose_range`, `paed_daily_max`, `paed_single_max`).
- [ ] **Pregnancy flag rule** — the clinician confirms that a *Pregnant* flag older than 42 weeks (294 days) should be ignored
  with a "confirm" note, and that *Breastfeeding* has no expiry (`server/src/shared/prescription-safety.ts`).
- [ ] **WhatsApp template approval (owner action)** — six `prescription` templates are seeded (WhatsApp, SMS, e-mail ×
  Arabic, English; Administration → Communication → Templates). A WhatsApp message outside the 24-hour customer window needs
  a template approved by Meta: submit the WhatsApp ones from your Meta Business account (body as seeded — `{{prescription_lines}}`
  is one line, never a line break), then enter the approved name in each template's *WhatsApp template name*. Until then
  *Send to patient* on WhatsApp reaches only a patient who wrote to the clinic in the last 24 hours — use SMS (or e-mail).
- [x] **e2e journeys (T039)** — `e2e/prescriptions-speed.spec.ts` (a set in three clicks, the Receptionist printing and sending from the Today board) passes on the built stack, 2026-11-09 (merged).
- [ ] **Walk the 1b scenarios** (`specs/053-prescriptions/quickstart.md`): a set from the chips (3 clicks); *Save as my set*;
  a child weighed today (20 kg, amoxicillin 250 mg/5 mL → 12 mL) and one never weighed (*Record weight*); *Repeat* from the
  hub; the Receptionist's *Prescription ready* → *Print* / *Send* (2 clicks) and nothing for yesterday's; *No known
  allergies* and the pregnancy flag on the patient form; *Administration → Prescription sets*.

## 052 bill hand-off (owner — the dentist's feedback of 2026-10-27 items 1–3; your decisions of 2026-10-28)

Merged 2026-10-29 (MVP v1.50) after the combined 045–053 gate. Your decisions (final): *Send cash bill* / *Send insurance bill* on the doctor's open visit, the desk
collects, *Close visit* at the end; the route kept on the invoice (`bill_as`), *Send insurance bill* only with an insurance
coverage in force, the desk switches cash ↔ insurance on the draft; services added after the bill was issued go on a
supplementary draft (one draft per visit — A8-2 closed); a visit with an issued, uncredited invoice cannot be cancelled;
*Collected by* (names for Payments Read holders, the doctor sees the state) and *Received by*; new grant *Invoices — Send*
(Owner, Admin, Doctor own visits); *Free follow-ups in the window* 1–20 — new clinics start with 1, existing clinics keep no
limit until they choose (recommended in *Finish setup*); after the allowance the next visit is a new consultation; only
follow-ups with no service done use it; exceptions by the 100 % discount or *Mark no charge*. Walks, in English and Arabic,
as `clinic_app`, with the dentist:

- [x] **Your clinic's allowance** (set to 1 in the 2026-10-29 walk) — *Administration → Organisation → Free follow-ups in the window* = 1 (your clinic existed
      before v1.50, so it has no limit until you set it; the *Finish setup* card recommends it).
- [ ] **Send while open** — an insured patient: the doctor records two fillings, *Services* shows *Send insurance bill* and
      *Send cash bill*; *Send cash bill* (1 click) → the card / waiting-table row reads *Bill sent — Draft* with *Take payment*;
      the desk takes the payment (the draft is reviewed and issued in the dialog); the visit is still open for the doctor.
- [ ] **Forgotten service** — the doctor adds an X-ray after the bill was paid: *Services not on the bill: 1* and *Send
      again* → a supplementary draft with the X-ray only (no consultation again); the paid invoice is unchanged; *Close visit*
      then leaves both alone. Also: Owner *Reopen* → add a service → *Close visit* → supplementary draft.
- [ ] **Switch the route** — on the invoice page of a draft, *Bill as* coverage ↔ cash (the shares change; the audit log shows
      the switch); an issued invoice offers no switch.
- [ ] **Collected by** — the visit's *Services* list: each row's invoice and state; as the receptionist / accountant / Owner
      the names ("Mona +1", click for amounts); as the doctor the state only. *Received by* on the invoice page and the
      patient's Billing tab.
- [ ] **Free follow-ups** — with 1: a consultation, a review (no service), then a third visit within 14 days → the booking
      dialog, the walk-in fee and the board say *New consultation* with its fee; a treatment session (a service done) in the
      window stays a follow-up.
- [ ] **Cancel a billed visit** — an open visit whose bill was issued: *Cancel visit* is refused naming the invoice; cancel
      the invoice (or refund and credit it in full) and the visit can be cancelled.
- [ ] **Later (your call)** — a bell notice to the desk when a bill is sent; splitting one visit between cash and insurance per
      line (brief D3a B); a paid-follow-up fee (D1b B); per-doctor allowances.
- [ ] **Edges the review left open (your call)** — (1) the visit's first invoice cancelled while a supplementary one stands: a
      rebuilt first bill has no consultation line (the visit's *Services* row says *Not on invoice*; the desk adds the line) —
      say if the consultation should come back automatically; (2) cancelling a visit needs its invoice cancelled or credited in
      full (credit notes); say if a refund must also be recorded first; (3) a *Cancel visit* landing in the same instant as a
      first *Send bill* can leave a draft that can never be issued — the desk cancels it.

## 051 doctor's visit flow (owner — clinic feedback of 2026-10-27, G3; your decisions of 2026-10-28)

Merged 2026-10-29 (MVP v1.49) after the combined 045–053 gate. Your decisions (final): *Open visit* replaces *Start visit* (start / resume / open, a closed visit
read-only); *Close visit* = *Complete visit* renamed, also on the doctor's row, apart from *Treatment finished*; reopening
stays Owner / Admin; one *Diagnosis* section; *Services need a diagnosis* off by default; `procedures.diagnosis_id`; a
service may link this visit's or an earlier visit's diagnosis; *Visits* with this visit and an upload per visit; one
service per tooth. Walks, in English and Arabic, as `clinic_app`:

- [ ] **Turn the setting on** — *Organization → Services need a diagnosis* for your clinic once the doctors know it (off by
      default; services recorded before stay unlinked).
- [ ] **Doctor's path** (spec *Click count*) — a checked-in patient: *Open visit* on the row starts the visit on *Diagnosis*;
      type the complaint, a sign, the notes (*Save notes*), pick a diagnosis on tooth 30; *Services → Add procedure* on tooth 30:
      *For diagnosis* is already picked; three teeth read *Quantity: 3 (one per tooth)* and save three rows; the list shows
      each *Tooth* and *Linked to*; *Close visit* on the row (*Confirm*) moves it to *Closed visits (n)*; *Open visit* there
      opens it read-only (upload, follow-up and *Treatment finished* still work).
- [ ] **Setting on** — with no diagnosis *Add procedure* shows the warning, *Open Diagnosis* and *Add diagnosis* (search or
      free text) — record one there and save; a service is never saved without one. Removing a linked diagnosis is refused,
      naming the service, until that service is cancelled.
- [ ] **Root canal stage 2** — a second visit of the same patient offers the first visit's diagnosis under *Earlier visits*.
- [ ] **Visits** — a first visit lists itself as *This visit*; *Add photo or X-ray* on an earlier row files an X-ray to that
      visit without leaving this one.
- [ ] **Reception and the Owner** — their waiting room keeps *All* and every status (payments live on *Done* rows). Say if the
      Owner who treats patients should get the doctor's *Open / Closed visits* view too (today it follows the own-scope
      Appointments Read of the Doctor role).
- [ ] **Later (your call)** — a `procedure_diagnoses` join table with up to four diagnoses per service (ADA / NPHIES claims),
      FHIR `Procedure.reasonReference` in the clinical export, grouped per-tooth rows in the Services list ("Filling × 3 — 14,
      15, 16"), a document count per row of *Visits*; 052 adds *Send cash / insurance bill* next to *Close visit*.

## 050 reception money (owner — the dentist's feedback of 2026-10-27, your answers D1–D6 of 2026-10-28)

Merged 2026-10-29 (MVP v1.48) after the combined 045–053 gate. Your decisions (final): **D1** the Receptionist never sees the doctors' income — a new grant *Income —
Read* (Owner, Admin, Accountant; a doctor their own), refused by the API; **D2** *My collections* = only the money she
recorded today (by the time it was recorded, never the payment date), with a printable hand-over slip; **D3** other
receptionists' payments are hidden from her work lists (Payments Read (a)) while a patient's or an invoice's payments and
the Today board stay whole; **D4** her Billing section = *Invoices* + *My collections*; **D5** no hand-over confirmation
step; **D6** existing clinics upgraded by a data step. Walks, in English and Arabic, as `clinic_app`:

- [ ] **Review custom roles (release note)** — after the upgrade open *Roles*: a custom role copied from the Receptionist
      still reads every payment (Payments Read `all`) until you set it to *own*; a custom role that reads invoices now also
      reads income (*Income and receivables*) at the matching scope — remove it where that role must not see doctors' income.
- [ ] **Receptionist** — the sidebar's Billing shows *Invoices* and *My collections* only; typing `/billing/income`,
      `/billing/receivables`, `/billing/payments` or `/billing/cash-summary` lands on the dashboard. *Check in and pay* and
      *Take payment* work as before; the patient's *Billing* tab and the invoice page list every payment (a colleague's too)
      with receipts; the Today board still names who took the fee.
- [ ] **My collections** — take two cash payments and one card payment, then open *My collections*: the totals by method,
      *Cash to hand over* and the invoice count match; a payment saved today with an earlier payment date counts today and
      shows *Dated …*. *Print hand-over slip*: the clinic header, your name and employee number, the branch, the day, the
      print time, the totals, the rows, and the *Handed over by* / *Received by* boxes (name, signature, time) — in Arabic
      right to left. A day with nothing recorded still prints.
- [ ] **Two branches** — a receptionist in two branches: *My collections* follows the header's branch switcher.
- [ ] **Accounts desk** — the Accountant keeps *Payments*, *Receivables*, *Cash summary* and *Provider income*; in the cash
      summary's *By receiver* card each name opens that person's collections, where that slip prints.
- [ ] **Doctor** — *My income* and *Receivables* show only their own; the provider picker is not offered.
- [ ] **Still open (your call)** — a recorded hand-over confirmed by a second person (brief D4 option B), drawer sessions,
      floats and blind counts (§23); restricting the payment date in the API.
- [x] **Rollback** — rolling back past v1.48 may run `server/prisma/rollback/20261029110000_reception_money.sql` (it puts the
      grants back; the previous release runs without it). *(documented in `docs/operations/release-rollback.md`; the script exists; checked 2026-11-06)*

## 049 setup readiness (owner — your request and decisions of 2026-10-28)

Written on `049-setup-readiness` (MVP v1.47), stacked on 048; the local gate has not been run yet — run it, then merge on
your go after 048. **D1 = A** (your answer): an existing clinic's default fee of 0 becomes *not set* and is asked once;
fees above 0 and every doctor's own fee stay; *billing confirmed* comes from past saves, invoices and payments. Walks,
in English and Arabic, as `clinic_app`:

- [ ] **Solo doctor sign-up** — sign up answering *Do you also treat patients?* = Yes: the bar says the clinic is not
      ready; the dashboard card lists the steps needed before work; book yourself, then *Check in*: refused with *Set …'s
      fee first* and *Fix it*; choose the fees (0 is fine) and press *Save* once in *Billing settings*: the bar goes, the
      check-in, the visit and the invoice work — without visiting *Users*.
- [ ] **Console** — *New clinic* with *The owner also treats patients* ticked: the Owner is a provider; unticked: the card
      offers *I treat patients myself* (one click) and *Add a doctor*.
- [ ] **Front desk** — a receptionist on a clinic whose doctor has no fee: the Today card reads *Fee not set* (no *Check in*),
      the walk-in dialog says so and keeps *Check in* off, a refused action says "Ask an owner or an admin"; no bar for her.
- [ ] **Upgraded clinic** — on a copy of a clinic whose defaults were 0: the card and bar appear once; one *Save* ends it.
      A clinic with fees above 0 and issued invoices sees nothing new.
- [ ] **Not set vs free** — in *Billing settings* an empty default reads *Not set*, a doctor's empty box reads the clinic
      default or *Not set*, the rows without a fee carry a badge; `?provider=` from the card focuses that doctor.
- [ ] **Still open (your call)** — a clinic without the billing module that still collects first (pre-existing: nothing is
      collected there, the setting has no effect); seeded service prices stay a *recommended* step; per-branch fees.
- [x] **Rollback** — rolling back past v1.47 runs `server/prisma/rollback/20261029100000_setup_readiness.sql` first
      (`docs/operations/release-rollback.md`). *(documented in `docs/operations/release-rollback.md`; the script exists; checked 2026-11-06)*

## 048 registration polish (owner — the clinic's feedback of 2026-10-27, your answers of 2026-10-28)

Written on `048-registration-polish` (MVP v1.46), stacked on 047; the local gate has not been run yet — run it, then merge on
your go after 047. To check in Arabic after the merge, signed in as a receptionist (`clinic_app`):

- [ ] **Registration** — *Add patient*: «ذكر» / «أنثى» each show a figure; picking one turns the *Photo* box from initials
      into that figure; a chosen photo replaces it. The calendar of *تاريخ الميلاد* stops at today; a later date typed by
      hand is refused under the field. Also *Register and book*, *Register and check in* and *Edit patient*.
- [ ] **Quick registration** — booking dialog → *New patient*: the gender carries the required mark, a second click keeps it.
- [ ] **Patient pictures** — a patient without a photo shows the figure on the file header (also once scrolled), the header
      search, the dashboard search and the pre-visit card; a patient imported without a gender still shows initials.
- [ ] **Names** — the dashboard card, the top-bar button and its dialog («قائمة انتظار اليوم»), the waiting table, the
      billing setting «الدفع قبل الدخول إلى قائمة الانتظار»; adding / removing a waitlist entry says «قائمة انتظار الحجز».
- [ ] **Just after midnight** (optional) — register a newborn with today's date between 00:00 and 03:00: accepted.
- [ ] **Still open (your call)** — figures in the visits, plans and waitlist tables and the Today board (their lists carry
      no gender today); an oldest allowed year of birth (D3 = none for now); the native calendar's day / month / year order
      follows the browser's language (D2 = C).

## 047 branch access (owner — audit Wave 2 TEN-02, your answers of 2026-10-27)

Built on `047-branch-access` (MVP v1.45 §6 rule 35), stacked on 046; merges on your go after 046. To check after the merge,
in a clinic with two branches:

- [ ] **Assign** — Admin → Users → a receptionist's *Details*: tick both branches, pick the *Default branch*, save.
- [ ] **Switch** — sign in as that receptionist: the header shows the branch switcher; the calendar, Today board and
      invoices follow the branch picked; untick a branch as Admin and the receptionist can no longer open it (no new
      sign-in needed).
- [ ] **Patient file** — search a patient registered in the other branch: found, and the file shows its visits, invoices and
      appointments from both branches.
- [ ] **Owner / Admin / Accountant** — see every branch in the switcher and every report. Say if the Accountant should not.

## 058 additional cost approval (owner — your decisions of 2026-10-30 #4 / #5 / #8 / #9)

Built on `058-additional-cost-approval` (MVP v1.58), stacked on 057; the planner merges after checking (Lane 3). **Clinic billing (H4) — walk it before it goes live.**

- [ ] **Walk it**: the doctor requests an extra crown (400) on an accepted plan → the receptionist records the consent (a guardian, in person, a signed paper) →
  the doctor and the receptionist cannot approve → the accountant approves in *Billing → Pending approvals* → a per-session plan gains a planned item of 400,
  a fixed plan an agreement version n+1; approve twice quickly and see one item. Emergency: record a procedure in a visit choosing the request, close the
  visit — it is not on the invoice; approve — it is billed once at 400; reject another — never billed.
- [ ] **Two small differences from the spec text**: an emergency procedure can name a request only while it is still pending (an approved request is carried out
  through its planned item), and the work is one unit (quantity 1) priced at the approved amount; and the Receptionist may read the requests of a plan (Additional Costs Read).

## 057 pricing agreement (owner — your analysis document and decisions of 2026-10-30)

Built on `057-pricing-agreement` (MVP v1.57), stacked on 056; merge on your word. **Clinic billing (H4) — walk it before the merge.**

- [ ] **Confirm one difference from the spec text** (the spec's *Decided by the planner* list is already approved): the billed / remaining figures of a fixed
  plan are in `GET /treatment-plans/:id/invoices` (Invoices Read), not in the plan read, and they are net of VAT.
- [ ] **Walk it**: accept a plan as *Fixed price* 3,000 by phase (1,000 / 2,000) → *Bill 1. …* → try again (refused) → issue it and credit 400 → *Bill* again
  bills 400 → phase 2 → a third time is refused; open a visit of that plan with a planned crown and an unplanned filling — only the filling is on the visit.

## 056 treatment sessions (owner — your analysis document and decisions of 2026-10-30)

Built on `056-treatment-sessions` (MVP v1.56), stacked on 054; merge on your word.

- [ ] **Confirm the four planner decisions** (spec *Decided by the planner*): a session visit has no consultation fee even outside the
  follow-up window; any doctor may hold a session of another doctor's plan; *Expected sessions* is optional; the reason is asked only when
  raising the number after acceptance. Also added while building: the system no-charge reason `treatment_session`, the Today stat
  `treatment_sessions`.
- [ ] **Walk it**: set *Expected sessions* on an accepted plan → *Book session* → check in (no fee, chip *Session 1/3*) → *Open visit* →
  record a procedure of the plan → raise 3 → 4 with a reason; cancel one booked session and see the numbers close up.
- [x] **Known gap**: the calendar grid and the appointment lists do not show the *Session k of N* label yet (the Today board, the plan page
  and the visit do); say if you want it there too. *(done on `chore/small-batch`: the appointment list and calendar cards show the session label, and the calendar read carries `plan_session` in one batched lookup; checked 2026-11-06)*

## 054 follow-up policy (owner — the tester's scenario and your decisions of 2026-10-30)

Built on `054-follow-up-policy` (MVP v1.54); merge on your word.

- [ ] **Choose your policy**: Administration → Billing settings → *Follow-up policy* — window (days), follow-ups it holds or *No limit*,
  follow-up fee; the *Finish setup* item clears on the first save. Decided 2026-10-30: new clinics keep 14 days / 1 follow-up; treatment
  sessions never use a follow-up (D5); each consultation keeps the policy of its day (D6).
- [ ] **Walk the tester's scenario**: register a patient, check in as a new consultation and pay, never open the visit; three days
  later check in again — the alert says *Follow-up — consultation on …*, no second consultation fee.
- [x] **Decision left for you**: the owner document's separate entitlement / redemption tables (§5.4) were replaced by two columns on the
  appointment (same rules FU-003 / FU-005 / FU-008); say so if you want the tables. *(superseded: feature 054 built the entitlement and redemption tables - `FollowUpEntitlement`, `FollowUpRedemption`, migration `20261030200000_follow_up_policy`; checked 2026-11-06)*

## 046 reception and visit decisions (owner — audit Wave 2, your answers of 2026-10-27)

Built on `046-reception-visit-decisions` (MVP v1.44 §8 rules 28–31, §9 rule 25); merges on your go. To check after the merge:

- [ ] **Early arrival** — open a patient's appointment booked for another day, press *Check in*, read the warning, *Check in
      today*: the appointment shows today and waits for payment; *Let in without payment* is not offered; the doctor's
      *Start visit* appears once it is paid. In a clinic with *payment before the waiting room* off it still waits for payment
      (your words: "it must pay") — say if you meant only clinics that collect first.
- [ ] **No-show** — *No-show* on a later appointment asks first; *Undo no-show* on a no-show puts it back and lowers the
      patient's count (the red *3 no-shows* flag goes away when it falls below 3).
- [ ] **Reopened visit** — reopen yesterday's completed visit as Owner: the Today board / calendar keep the appointment
      *Completed*; the visit, the visits list and the patient timeline show *Edited after completion*.
- [ ] **Reschedule day** — Appointments, day view by doctor, *Reschedule day* in a doctor's column: *Check* a move to another
      doctor, then *Move*; try a cancel with a reason and *Tell the patients*. Not built yet (ask if wanted): blocking that
      doctor's day so nobody books it again after the move.

## 044 launch blockers follow-ups (owner — Wave 1 of the 2026-10-25 audit)

Engineering of Wave 1 is on `044-launch-blockers` (MVP v1.42); FIN-04 (three-decimal currencies, your decision of
2026-10-26: full support) follows as feature 045. What only you can do:

- [ ] **Hall screen on the real TV (TEN-01)** — Branch settings → *Calling patients* → *Table, sound and waiting-hall screen*
      → *Hall screens* → *Add screen*; open the link on the TV (it is shown once — copy it then), press *Start*, call a patient
      from the waiting room and see the ticket; then *Remove* and watch the TV say its link was removed. Sign the hall TV's old
      staff account out (or delete it) — it is no longer needed.
- [ ] **WhatsApp numbers connected by support (MSG-01)** — every hand-connected number needs its **app secret** saved again in the
      console (*Verify* says so for one saved before 044) and the console's *Webhook* address + verify token entered in that
      number's Meta app (WhatsApp → Configuration → Webhook, subscribe to `messages`); then a STOP reply from a real phone.
- [ ] **Embedded Signup (MSG-02)** — set all four `META_APP_ID`, `META_APP_SECRET`, `META_EMBEDDED_SIGNUP_CONFIG_ID`,
      `META_WEBHOOK_VERIFY_TOKEN` (the API refuses some without the others) and point the platform app's webhook at
      `https://<app host>/api/v1/webhooks/whatsapp`.
- [ ] **E-invoicing in production (FIN-03)** — while the provider is the sandbox, production needs `ALLOW_SANDBOX_EINVOICING=true`
      and every platform PDF prints *Test document — not a tax invoice*; a real provider (after ZATCA onboarding, F-2) refuses
      to start until `SELLER_*` hold the real entity, VAT (`3…3`, 15 digits) and CR (10 digits) — F-3.
- [ ] **Paging (OPS-01)** — optionally `GRAFANA_ALERT_WEBHOOK_URL` (a chat or paging webhook for critical and security alerts);
      the certificate and queue-backlog rules are in K2's alert drill.
- [ ] **CI (REL-01)** — the workflow is hardened but stays off (your decision 2026-10-26); switch it on when you want the
      cloud gate (`docs/operations/release-rollback.md`).

## 045 three-decimal currencies (owner — audit FIN-04, your decision 2026-10-26: full support)

Built on `045-three-decimal-currencies` (MVP v1.43 §12 rule 36); merges on your go. What only you can do:

- [ ] **Walk a fils clinic** — a test clinic in KWD (or BHD / OMR / JOD) before its first invoice (*Billing settings → Currency*):
      a service at 12.345, a visit billed with an insurer split and VAT, a part payment of 1.125, a refund of 0.005, a credit
      note; the invoice, receipt and statement PDFs, *Reports* (revenue, outstanding + its CSV), a segment *Outstanding balance
      greater than 0.005*, and a payment-reminder message — every amount with three decimals, in English and Arabic.
- [ ] **Accountant check** — shares and taxes round half-up to 0.001 per share (as rules 14–18 do to 0.01 today); confirm that
      is what a Kuwaiti / Bahraini / Omani / Jordanian clinic's accountant expects, and whether cash rounding (5-fils coins)
      is ever wanted (left out: no legal requirement found).
- [ ] **Sign F-6** in `docs/audits/2026-10-25-production-readiness/10-owner-signoffs.md` after the walk.

## Wave 0 — your checklist before the first real clinic (audit 2026-10-25)

The engineering part of Wave 0 is merged (043, f59e103, 2026-10-26). What is left can only be done by you, counsel, a
clinician or a provider. Ids are those of `docs/audits/2026-10-25-production-readiness/10-owner-signoffs.md` — sign and date
each row there; most map to a line of `docs/operations/go-live-checklist.md`. When every **pilot** item below is ticked and
drills K1/K2 are recorded, the audit's decision moves from NO-GO to **CONDITIONAL GO** (update `00-executive-decision.md`).

### Legal (counsel)
- [ ] **L-1** Lawful basis and controller/processor roles for patient data; DPA signed with the pilot clinic.
- [ ] **L-2** Hosting provider and region (D3) — **including the backup remote's region**. See `docs/operations/hosting.md`
      for options and prices.
- [ ] **L-4** Retention schedule: data after cancellation (`TENANT_RETENTION_DAYS`, placeholder 90 days), clinical records,
      invoices, audit logs (immutable, hold clinical values), backups of deleted clinics.
      **063 addition:** the clinic's signed e-invoice documents (ZATCA) — the clinic as taxpayer must keep them for the statutory
      period (verify the VAT Implementing Regulations article number); built so the clinic's export carries every XML. Open question
      for counsel: must the *platform* keep copies for the clinic after deletion or cancellation (today: no, nothing is kept).
- [ ] **L-8** Breach-notification duty and a named contact (regulator, clinics, patients).

### Keys, backups and monitoring
- [ ] **S-1** Generate the offline `age` key pair; two custodians; sealed copies. Put the public key in `BACKUP_AGE_RECIPIENT`.
- [ ] **S-2** Back up `deploy/secrets/platform-master-key.json` separately (encrypted, off the server).
- [ ] **S-3** Backup bucket with Object Lock or versioning; server credentials that cannot delete locked versions (go-live C5).
- [ ] **S-4** Documents in the backup remote: an rclone `crypt` remote, or a written decision to keep them plain at the provider
      (AUD-10) — and make the public site's "encrypted backups" wording match (L-7, go-live C4).
- [ ] **S-6** External uptime monitor on `https://<domain>/health/ready`; a dead man's switch URL in `BACKUP_HEARTBEAT_URL` (the
      API now refuses to start without it); a named on-call person who has read `docs/operations/incident-response.md`.
- [ ] **K1** Restore drill on an isolated VM with the key holder (`docs/operations/backup-restore.md` *Drill K1*); record RTO/RPO.
      (The local rehearsal `bash deploy/backup/rehearse-local.sh` passed 2026-10-26 — it is not K1.)
- [ ] **K2** Alert drill: stop the API → the uptime monitor pages a phone; break the backup remote → the heartbeat goes missing
      and pages; if the log stack is on, set `GRAFANA_ALERT_EMAILS` and trigger each rule once (S-7).
- [ ] **S-8** For each deploy while CI is off: the local gate log and image IDs in the *Release record* of `docs/operations/release-rollback.md`.
- [ ] **S-9** `PLATFORM_ALLOWED_IPS` (**space-separated**), the first and a second platform owner, passkeys.
- [ ] **S-10** The clinic's Owner and Admins set up their second factor and saved the recovery codes.
- [x] **S-11** Inspect `clinic_system.rar` at the repository root and move it out of the working tree. *(`git log --all -- '*.rar'` is empty and no .rar exists within two levels of the repository's parent folder: it was never committed and is gone; checked 2026-11-06)*

### Providers and money
- [ ] **P-4** An SMTP relay with SPF/DKIM/DMARC, `SMTP_HOST` set — otherwise password resets and invitations are never sent.
- [ ] **P-1 / P-2 / P-3** only if used in the pilot: Meta verification + approved WhatsApp templates; webhook URL + app secret
      per connection and a real-phone STOP walk; SMS sender IDs.
- [ ] **F-5** VAT settings of the pilot clinic (rate, citizen exemption) checked by the accountant.
- [ ] **F-7** The accountant's answers on the clinic's own invoices (e-invoicing duty, cancelling issued invoices, discounts on
      the printed invoice).
- [ ] **F-8** Who holds *Invoices — Discount*, the maximum discount, whether the front desk may edit line prices.

### Clinical (a licensed clinician)
- [ ] **C-1** Tooth notation on screens and prints (043: every tooth in the reader's notation; Palmer prints as FDI and says so).
- [ ] **C-2** The *Medical notes* alert (amber, beside allergies) and alert rules ("no known allergies").
- [ ] **C-3** The dental catalogue (202 ICD-10-CM K00–K14 codes + symptoms, signs, chronic conditions).
- [ ] **C-4** Periodontal staging and its missing-input behaviour — only if perio is used in the pilot.
- [ ] **C-6** Finding suggestions, intake ranges, adult chart age, visit report contents, text-suggestion wording, multi-tooth rules.
- [x] **C-7** May a check-in or no-show happen before the appointment's day? (W-05) — yes, after a warning (owner 2026-10-27,
  046); a clinician may still review the wording of the two warnings.

### Pilot limits and operations (record in `10-owner-signoffs.md`)
- [ ] **Pilot limits** — one Saudi clinic in SAR; no waiting-hall *display* call mode (S-12) until Wave 1 1.1; no marketing
      campaigns until Wave 1 1.2; no platform tax invoices (F-2) until Wave 1 1.4. *044 (once merged)*: the display mode is
      safe with hall-screen links (1.1); campaigns need 1.2 plus P-1 / P-2 / L-6; platform PDFs print as test documents until
      F-2 is done (1.4) — record what the pilot keeps off in `10-owner-signoffs.md`.
- [ ] **O-1** Clinic set-up (profile, branch, rooms, hours, staff, services and prices, billing settings, templates).
- [ ] **O-2** Import existing patients (their medical notes now show) — or decline.
- [ ] **O-3** Staff training in Arabic and English; **O-4** the manual UAT of the audit's `05` §6 for receptionist, doctor,
      assistant, accountant and Owner; **O-5** support contacts and in-app Help checked; **O-6** pilot-exit criteria agreed.
- [ ] **TST-01** One green Playwright run on staging (never on the production checkout — it rewrites `deploy/.env`).
- [ ] **On production after every deploy**: `node dist/cli/rls-check.js` as `clinic_app` exits 0 with no `PROBLEM` line;
      `PLATFORM_ALLOWED_IPS` refuses an outside address at Caddy and the API; certificates on the app, admin and public hosts.

### Left out of 043 (engineering, small)
- [x] The import preview's English "Procedure on tooth N" text and the perio furcation error name the stored tooth number; *(done in `e19e092b` (both notations in the import preview and the furcation error; medical notes on the appointment dialog); checked 2026-11-06)*
      medical notes are not on the appointment dialog's alert line.

## 037 front desk follow-ups (owner — the tester's notes, decisions D1–D6 of 2026-10-22)

- [ ] **Walk the front desk with the tester (N20)** — side by side, reception and doctor: *Check in and pay* on a booked
  patient (the card turns *Paid*, the doctor sees *Paid*, completing the visit adds no second consultation), *Walk-in*
  from the waiting room, *Register and check in*, a free follow-up the next day (D5), an insured patient's copay.
- [ ] **Who may discount** — the Receptionist has no *Invoices — Discount* by default (D2 B); grant it in *Roles* if
  the clinic wants it, and set *Maximum discount per invoice (%)* in *Billing settings* (empty = no cap; Owner and
  Admin are never capped).
- [x] **Visit page buttons (D1)** — the eight buttons stay; decide in the joint session whether *Treatment plan* and
  *Documents* should share a *More* button. *(decided: the eight buttons stay; the owner can raise it at the walk; checked 2026-11-06)*

## 034 data lifecycle and domains follow-ups (owner decisions)

- [ ] **Retention period (D10)** — `TENANT_RETENTION_DAYS` is a placeholder of **90 days** after cancellation before a
  clinic's data may be deleted. Confirm with your lawyer (medical-record retention in each country you serve, your
  contract terms), then set it in `deploy/.env`.
- [ ] **Custom domains on which plans (D9)** — only the Enterprise placeholder plan has the `org.custom_domains` module.
  Decide which plans get it (console → Plans) and whether it costs extra.
- [ ] **PDPL wording and deadline** — data requests are due in 30 days, extendable once by 30; the erasure note says
  medical records are kept for the retention period. Have a lawyer read the *Data requests* page and the reminder e-mails
  (both languages).
- [ ] **Brand on clinic addresses (D12)** — clinic addresses and e-mail links use the clinic's name and logo; the product
  name on the main sign-in is still the placeholder.
- [ ] **Turning clinic addresses on** — needs a wildcard DNS record `*.<APP_BASE_DOMAIN>`, `TENANT_SUBDOMAINS=true`,
  `APP_BASE_DOMAIN`, a random `TLS_ASK_TOKEN`; read `docs/operations/tenant-lifecycle.md` first (Let's Encrypt limits).
- [ ] **First restore drill** — follow `docs/operations/backup-restore.md` on a separate machine and record it in the
  console (*Health → Restore drills*); then every quarter.
- [ ] Walk in a browser, both languages: *Clinic data* → export → download; console *Data* tab → schedule a deletion of a
  cancelled test clinic → confirm as its Owner → run `lifecycle-tick`; *Data requests* → record, extend, refuse;
  *Address and domains* → change the name; sign in on `<slug>.localhost:5173` of another clinic → you are handed over.
  (2026-10-22: the agent walked all of these but the hand-over and the extend/refuse buttons — audit report section M.3.)

### 034 review proposals (2026-10-22 — audit report section M.4; not built)

- [ ] **Check clinics created before the first API start** — a clinic made by `bootstrap` or `demo-clinic` on a fresh
  database before the API had ever started got near-empty system roles (fixed for new clinics, W2-01). For each existing
  clinic, compare its roles' grant counts with a new one (console → clinic → Staff, or `SELECT r.slug, count(*) FROM
  roles r JOIN role_permissions rp ON rp.role_id = r.id WHERE r.organization_id = '<id>' GROUP BY r.slug` — a
  receptionist has about 20, an admin about 61); fix a short one under *Roles* by hand.
- [x] **Hand-over confirmation** (P3) — before redeeming a hand-over code, show the account and clinic and ask
  *Continue*; never replace a different session silently. Adds one click to a cross-address sign-in. *(done on `chore/small-batch`: the page asks `POST /auth/handoff/peek` who the code signs in (nothing spent) and signs in only on Continue; "never replace a different session silently" is held because Continue is the only way a session opens; checked 2026-11-06)*
- [ ] **Clinic addresses certificates** (P3) — before turning `TENANT_SUBDOMAINS` on: a wildcard certificate for
  `*.<APP_BASE_DOMAIN>` (DNS-01 with your DNS provider) so on-demand issuance is only for custom domains — Let's Encrypt
  allows 50 new certificates a week per registered domain.
- [ ] **Custom domains: squatting and pointing** (P3, before custom domains are sold) — decide: hosts unique only once active (whoever verifies first),
  pending hosts expire after N days, a cap per clinic; the daily check also verifies the CNAME points at the service;
  reset / invitation / hand-over links use the clinic's subdomain, not its custom domain. A clinic whose plan dropped
  custom domains: turn its hosts off (needs a new *not in plan* reason).
- [ ] **Overdue data requests** (P3, legal - ask the lawyer) — may a request be extended once it is already overdue? Today it can, and
  the overdue flag clears.
- [ ] **A "system" actor in the clinic audit log** (P3, spec §17) — the daily job's changes need a person today (the
  Owner who added a domain; the confirming Owner and the scheduling operator for a deletion run).
- [ ] Smaller items (P4), cosmetic ones still open: edit notes on a data request; "Due today"; translated step names on the console's deletion card; Arabic names in Arabic e-mails;
  lead page labels; the public site's "1 workflows"; a support session that survives a reload. Done 2026-11-06 on `chore/small-batch` (or already built): the rate limit on `/api/public/tenant-host`
  (`router.use(publicReadLimit)`); no `includeSubDomains` on the custom-domain site (C3-13, `caddy-domains.test.ts`); the console refuses changes to a deleted clinic
  (`refuseWritesToDeletedClinic`); production refuses a future `--at` in every tick CLI (`tick-time.ts`); a deletion sweeps the clinic's cached answers; the sign-in page says
  "this clinic account has been deleted".

## 033 landing experience follow-ups (owner decisions)

- [x] **Art direction** — answered 2026-10-22: the owner sent Human Atlas as the reference; 036 drew the body as layered
  original anatomy (skin, skeleton, organs as the regions) with a *Skin / Skeleton / Organs* choice.
- [ ] **036 look sign-off** — open the journey (*Explore the body*) in Arabic and English, on a desktop and a phone:
  the organs, the three layers, the heartbeat and breath when the body appears (they rest within 5 seconds), and the
  colours (`--color-scene-bone`, `--color-scene-organ` in `landing/src/styles/scene.css`). Approve or say what to change.
- [ ] **Tour screenshots** — captured from the fictional demo clinic (`docs/operations/public-site.md` *Tour screenshots*);
  look at all 28 images (7 steps × Arabic/English × desktop/phone) before they go public.
- [ ] **Not-yet specialties' copy** — twelve specialties seeded as *requested* (cardiology … general practice) with
  one-line summaries in both languages; edit them in the console (Specialties) if you want other wording.
- [ ] Walk the journey in a browser, both languages: hover the heart → *Cardiology · Not yet*; head → mouth → *Gums*;
  choose Dentistry → the cards assemble, *Skip*; *Explore your workflow*; Cardiology → *Request my specialty*; change a
  status in the console and reload the site a minute later.

## Visit page with buttons (your brother's request, 2026-10-19 — first version built)

- [ ] **Review session with your brother**: open any visit — patient card and *This visit* card side by side,
  *Earlier visits* under them, then the buttons *Complaint and notes · Diagnosis · Services · Dental chart ·
  Periodontal chart · Treatment plan · Documents · Summary* (one section open at a time, ticks and counts on the
  buttons). Decide what to cancel or move (he mentioned removing some items); I adjust in a follow-up.
- [x] Quick-login doctors made bookable — `npm run seed` re-run on the dev database (it turns *Provider* on for the
  seeded doctors). Restart the dev servers (`npm run dev` in server/ and client/) to see today's changes — the API on
  :5000 was still running old code, which is why the old waitlist naming still showed.

## 032 subscription billing follow-ups (owner decisions)

- [ ] **Payment gateway (D7)** — choose the KSA gateway (mada, Visa, Mastercard, Apple Pay, tokenised renewals). Until then
  `PAYMENT_GATEWAY=sandbox` (test cards on a page of our own, no real money) in dev/staging and `none` in production
  (subscribing answers *online payment is not available — contact us*; bank transfer from the console still works). The
  real driver implements `server/src/shared/payments/gateway.ts`; the checklist is in `docs/operations/billing.md`.
- [ ] **ZATCA onboarding** — the operator's own e-invoices use a sandbox provider (hash chain, QR, signature with a test
  key). Onboard with ZATCA (CSID, production certificate) and replace `EINVOICE_PROVIDER=sandbox`; see
  `docs/operations/billing.md` *E-invoicing*.
- [ ] **Seller details** — `SELLER_NAME(_AR)`, `SELLER_VAT_NUMBER`, `SELLER_CR_NUMBER`, `SELLER_ADDRESS`, `SELLER_CITY` are
  placeholders on every platform invoice until set (D12 brand + the company's registration).
- [ ] **Prices (D4)** — subscription amounts come from the plans (VAT added at 15 %); the placeholder plans' prices are
  charged until you set real ones in the console.
- [ ] **VAT outside KSA** — every clinic is charged Saudi VAT 15 %; decide the rule for GCC clinics (reverse charge / zero rate).
- [ ] **Dunning schedule** — retries on days 1, 3, 7 and a 14-day grace (`BILLING_RETRY_DAYS`, `BILLING_GRACE_DAYS`); bank
  transfer due in 14 days (`BANK_TRANSFER_DUE_DAYS`). Confirm with the business.
- [ ] Walk in a browser, both languages: a trial clinic subscribes (sandbox page, Visa •••• 4242), downloads the invoice
  PDF (QR), changes plan, cancels and resumes; a declined card (Mastercard •••• 0002) → *Pay now*; the console's
  Subscriptions / Invoices / Revenue, a bank-transfer subscription and *Mark paid*, a refund (asks for the code).

## 031 public site and onboarding follow-ups (owner decisions)

- [ ] **Brand and domain (D12)** — the site, e-mails and sign-up say `Clinic System` / «نظام العيادة» until decided; set
  `PUBLIC_BRAND_NAME(_AR)`, `PUBLIC_SITE_ADDRESS`, `PUBLIC_SITE_URL`, `PUBLIC_APP_URL`, `PUBLIC_API_URL` and rebuild the web image.
- [ ] **Prices and public plans (D4)** — the pricing page shows the placeholder plans marked public; set real prices and
  `is_public` in the console, then rebuild the web image (the site reads a build-time snapshot).
- [ ] **Legal review** — privacy, terms, DPA, cookies and sub-processors pages are drafts marked *pending review*; bump
  `TERMS_VERSION` / `CONSENT_TEXT_VERSION` when the reviewed texts go live.
- [ ] **Clinical review of coverage texts (D18)** and real screenshots for the tour (the tour uses illustrated placeholders).
- [ ] **Five-tester timing** of the journey (SC-001) and the 15-minute first-appointment target (SC-004) with real people.
- [ ] Set `PUBLIC_CHALLENGE_SECRET` (≥ 32 random characters) in production — the API refuses to start without it.
- [ ] Walk in a browser, both languages: the site journey, a specialty request, a sign-up (open the e-mailed link), the
  checklist, an invitation (accept the link), the console funnel's visitor steps.

## 029 production-observability follow-ups

- [ ] Create personal Grafana accounts and set `GRAFANA_ALERT_EMAILS` before go-live.
- [ ] Time the 60-second test once by hand in the Grafana screen and run the console's logging drill against a real
  deployment with the stack (the agent's 2026-10-18 drill measured the query through Grafana's API and the CLI drill).
- [x] Short one-off containers (`docker compose run --rm` jobs that exit within ~15 s) are not collected by Alloy —
  consider a shorter discovery interval or keeping job containers a minute before removal if their lines matter. *(done on `chore/small-batch`: Alloy discovers every 5 s, asserted by the observability-stack test; checked 2026-11-06)*
- [x] Loki / Grafana lines with their own JSON `service` field (`cluster`, `http`) are labelled with it — consider
  keeping the compose service name for non-application containers in `deploy/observability/alloy.alloy`. *(done on `chore/small-batch`: only the api and worker containers name their service in the line, asserted by the observability-stack test; checked 2026-11-06)*
- [x] `message.dispatch.failed`'s `channel` field is `'unknown'` — the send job only carries the message id; fix *(done in `5f6b6532` (`channelOfMessage`, `message.queue.ts`); checked 2026-11-06)*
  needs a small repository read in `message.queue.ts`'s failed handler.
- [x] `timedCall('s3', …)` logs a normal "not found" read (`open()` returning `null`) as `outcome: 'error'` — consider *(done in `5f6b6532` (`storage.ts`: a not-found read is an ok call); checked 2026-11-06)*
  suppressing that case so it does not count towards `obs-dependency-failing`.

## 030 dark mode follow-ups

- [ ] Walk every page of the clinic app and the console in **Dark**, English and Arabic (quickstart scenarios 1–10 in
  `specs/030-dark-mode/quickstart.md`), especially the throttled reload (no white flash) and the light islands.
- [ ] The light theme changed slightly for contrast (WCAG AA): faint text, warning/success colours and form-control
  borders are darker than before — confirm you are happy with the look.

## Audit C2 follow-ups (2026-11-02)

- [x] **D12 / CLN-05 - perio *Health* only with bleeding recorded** is not built (C2b): `PerioSite.bleeding` must become nullable (unrecorded vs no), the shared `perio-assessment.ts`, its client mirror, fixtures and the entry grid follow. *(done in merge `7fe220f6` (C2b): `PerioSite.bleeding` is nullable, `bleedingRecordedSites` in `perio-assessment.ts`; checked 2026-11-06)*
- [ ] Owner walk of C2: complete an appointment without a visit as Owner (reason) and as reception (refused); reopen a visit with a reason; photograph a patient whose consent was refused; check an Arabic and an English visit print for the tooth notation line.

## Messaging providers - waiting on the owner's choice (audit C6-16, 2026-11-05)

- [ ] **C6-16 - SMS and e-mail delivery receipts, bounces and the inbound SMS opt-out: BLOCKED on the owner's SMS and e-mail provider choice.** Only WhatsApp has
  delivery reports today (`webhook.routes.ts`); SMS and e-mail messages stay `sent` for good, a hard bounce is never fed back to the patient file, and the SMS
  opt-out is "call the branch" (`shared/marketing.ts`). Each provider has its own receipt and inbound-message format (payload, signature, status words), so nothing is
  built against a guessed one. When the providers are chosen: (a) a signed receipt webhook per channel that moves a message `sent -> delivered | failed` through the
  existing status machine (`message-status.ts`) and records the provider's reason; (b) a hard e-mail bounce marks the patient's address unusable (a visible flag in the
  patient file, the next automatic message to it is `failed` / `invalid_recipient` as in T2-5); (c) an inbound SMS `STOP` / `إيقاف` withdraws consent through the same
  path as the WhatsApp reply (`consent.optOutByWhatsApp` generalised to the channel, `marketing_method`), with the clinic's sender ID registered for it; (d) a real-number
  end-to-end test of each (see the C6-18 go-live items: sender-ID registration, SPF/DKIM/DMARC). Evidence: `docs/audits/2026-10-25-production-readiness/evidence/C6-messaging.md` C6-16.

## Visit documents — Egypt-first sick-leave decision (MVP §29 VD4 / VD8, owner's decision 2026-11-06)

- The owner approved an Egyptian **medical rest recommendation**. The [implementation plan](agents/egypt-medical-rest-plan.md) records the sources, approved scope and acceptance criteria.
- [ ] **Official sick leave** remains a separate decision under VD4 and VD8. For Egypt, confirm which facilities can issue it, under which employment or insurance rules, and whether any form, signature, seal or submission channel is prescribed. Assess other countries separately.
- Existing Saudi context: the Ministry of Health's statement of 9 March 2025 ([MoH news](https://www.moh.gov.sa/en/Ministry/MediaCenter/News/Pages/News2025-03-09-001.aspx), read 2026-11-06) calls *Sehhaty* the regular method, says sick leaves are checked against the beneficiary's medical record, and warns that forging a medical report is a crime. It does not directly settle whether a clinic-printed certificate is invalid. This evidence applies to Saudi Arabia, not Egypt.
## Settlement after payment - two owner decisions (066 review, 2026-11-22)

- [ ] **Should the plain *Credit note* button obey the discount ceiling?** `POST /invoices/:id/credit-notes` (Invoices Update) still issues an invoice-level credit note of any amount with no second approver, as it did before 066. 066 now counts those notes toward the ceiling of later *Discount after payment* requests, but the button itself can still give a large discount alone. Options: (a) keep it for corrections by trusted staff (today); (b) send every invoice-level patient note on an issued invoice through the discount request when it passes the ceiling; (c) remove the button and use *Discount after payment* only.
- [ ] **How should an invoice-wide discount share across lines when one line is returned later?** A whole-line return credits the line's full price; an earlier invoice-level discount is not taken off it. Example: lines A 500 + B 500 paid, a 10 % discount (100) refunded, then line A returned: the patient gets 500 back and has paid 400 for B, which was worth 450 after the discount. Options: (a) keep (the invoice total still caps every credit); (b) take a share of earlier invoice-level discounts off each line's returnable amount, in proportion to the line. Rule 44 / 049 code: `invoice.credit.ts` `lineFigures`, mirrored in `ReturnDecisionDialogs`.

## Parked - only if a partner or operator asks

Wishes and rare cases that the pilot does not need (decided 2026-11-06). Nothing here is blocking; pick an item up when a partner clinic or an operator asks for it.

- [ ] Later, if wanted: a spoken announcement or a printed ticket slip — not in 041 (the hall-screen link came with 044).
- [ ] **Body-map drawing** — the front/back figure is drawn in code (original, simple); an illustrator's version can
  replace `components/derm/BodyMap.tsx` `Silhouette` and `bodySites.ts` shapes without changing data.
- [ ] **Biopsy turnaround** — 14 days for every clinic (DM7); make it a clinic setting if partners ask.
- [ ] **HEIC photographs** — phones' HEIC files are refused (JPEG / PNG / TIFF only); convert on upload later if needed.
- [ ] **Patient import** — the CSV import keeps only the ID number; say if an ID-type column is wanted.
- [ ] **Large clinics** (P3) — keyset paging for exports, multipart upload for archives over 5 GB, batched deletes. The pilot does not need it.
- [ ] **3D later?** — the explorer has a renderer seam; a three.js body can replace the drawing on capable devices.
- [ ] SMS verification at sign-up (the roadmap's "e-mail and/or SMS") — e-mail only for now. It also waits on the SMS provider (audit C6-16).
- [ ] **Edit a clinic's profile from the console** (name, type, country, plan label): the spec described `PATCH /platform/tenants/:id` with the `tenants:update` key, but no route
  or screen uses it. DOC-02 (2026-11-06, spec v1.63.17) amended the spec and dropped the unused `tenants:update` grant from the platform matrix; build it, with a new key, only if the operators ask - it needs a step-up, a platform audit entry and a
  clinic notice when the country or currency changes (the clinic's money digits are cached by currency).

## Housekeeping

- [ ] **Re-enable GitHub Actions CI** — the `CI` workflow (`.github/workflows/ci.yml`) was disabled on GitHub on 2026-10-18 at the
  owner's request (and the run in progress cancelled). Turn it back on with `gh workflow enable CI` (or GitHub → Actions → CI →
  *Enable workflow*). The workflow file is unchanged; until re-enabled, run the checks locally before pushing.

- [ ] `MFA_ENFORCE_PRIVILEGED` is forced on in production — confirm the production env file sets the Owner/Admin second factor policy you want.
- [ ] Review the lead-retention default (`LEAD_RETENTION_MONTHS=24`) and trial lengths (`TRIAL_DAYS=14`, `TRIAL_GRACE_DAYS=7`) with the business owner before pilot.

## Deferred future clinic content

- [x] **Bilingual baseline from the current catalogues** — the 23 built-in dental services now have Arabic names; seeding fills a missing Arabic label on an existing seeded service without changing a non-empty clinic label or its pricing, clinical, status, category or code values. The existing visit-document types remain the only supported set: medical report, medical rest recommendation, review notice and detailed report. The menu now calls the Egyptian recommendation *Medical rest recommendation / توصية باجازة مرضي*. No additional clinical document kind was inferred.
- [x] **Expand the dental service catalogue** — the owner supplied the complete bilingual category and service list on 2026-11-30. Feature 078 implements all 85 DENT codes plus the unpriced rows, SAR reference prices, midpoint rule for ranges, branch-safe insert-only seeding and inactive review rows for unresolved overlaps. See `server/src/modules/service/dental-catalogue.seed.ts` and MVP §12 rule 50.
- [ ] **Assess and add other supported bilingual medical report types** — if the proposed 20 English/Arabic names are supplied later, assess each for suitability and implement approved types through the existing visit-document and report system. Follow MVP §29 and its audit, permissions, immutable issuance, document access and PDF/export rules. Official sick leave and other legally or clinically sensitive types require the applicable country-specific review under §29 VD4/VD8. No 20-name list is present in the approved plan or repository, so do not infer additional document types.

## Engineering follow-ups (agents, not the owner)

- [ ] **Entitlements e2e flake** — `e2e/entitlements.spec.ts` "a module the plan lacks is read-only with a notice": 422 where 403 expected, 2 in about 10 early runs (2026-11-09; none in the later ones), cause unknown; check the `entitlements diag:` log line the test prints when it recurs (it shows the database's plan and the API's answer), and look for a validation answer before the entitlement refusal under some cache state.
