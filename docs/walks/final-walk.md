# Final walk: results log

**Date:** 2026-10-23 · **Branch:** `chore/final-walk`

**Script of the walk:** follow the stories themselves. Use `docs/user-stories-and-workflows.md` for the English pass
and `docs/user-stories-and-workflows.ar.md` for the Arabic pass (MVP v1.34, 136 stories). This file repeats none of
their steps. It holds the setup, the checks to apply on every screen, the security checks, and one results row per
story id.

## 1. Purpose and how to record

This is the last manual walk before maintenance moves to Codex. It has two goals:

1. **Find UI bugs in every feature.** Walk all 136 stories in the screens where a user would do them, in English and
   Arabic.
2. **Confirm the security behaviours in a real browser** (section 5).

**Suggested split of the two passes.** It covers every theme, language and width without walking everything four times:

- **EN pass**: English, light theme, desktop width. Spot-check phone width on the busy screens.
- **AR pass**: Arabic, dark theme, phone width (~390 px). Spot-check desktop width.

**Marks** for the EN and AR columns:

| Mark | Meaning |
|---|---|
| ✅ | The story works as written, and the every-screen checks (section 3) pass on its screens |
| ❌ F-NNN | A bug. Write a finding (format below) and put its number in the cell, e.g. `❌ F-007` |
| ⏭ | Not testable in the browser. The *where* cell names the way to check it (CLI command or test file). Write `⏭ ok` once that check passed |

If a story's text no longer matches the product but the product is right, mark ✅ and note `doc` in the last column.
Section 7 already lists the stories that look out of date.

Cross-references inside cells drop the `US-` prefix (e.g. *after OPS-28*), so each full story id appears only once in
this file.

**Finding format.** Add findings at the end of section 6, numbered `F-001`, `F-002`, …

```text
F-001 · <full story id, e.g. REC-04 with its US- prefix> · /today (Today board) · AR · dark · 390 px · check E4
Steps:    1. Sign in as Salma (Receptionist)  2. Check in and pay on Layla's card  3. Close the dialog
Expected: card shows the Draft chip and Take payment
Actual:   card shows no chip until reload
Severity: blocker / major / minor / cosmetic / doc
Fix:      <commit hash once fixed>
```

Severity guide:

- **blocker**: data loss, a security failure, or a story that cannot be done.
- **major**: the story works only with a workaround, or a screen is broken in one language or theme.
- **minor**: wrong state, missing feedback or a messy layout.
- **cosmetic**: alignment, spacing or wording.
- **doc**: only the story text is wrong.

## 2. Setup

### 2.1 Server environment (`server/.env`, values not shown here)

| Setting | For the walk |
|---|---|
| `NODE_ENV=development`, `DEV_QUICK_LOGIN=true` | One-click sign-in per user on the clinic login page, and *Dev sign-in* in the console. The server mounts it only in development. The apps show it only on Vite **dev** builds (`npm run dev`, not `vite preview`) |
| `DATABASE_URL` | Must connect as **`clinic_app`** (no superuser, no `BYPASSRLS`; password = `DB_APP_PASSWORD`), so row-level security is on. A superuser URL still works but logs *"The application database role … bypasses row-level security"* and gives **no isolation**. The isolation checks then mean nothing |
| `DATABASE_BYPASS_URL` | `clinic_bypass` (`BYPASSRLS`; password = `DB_BYPASS_PASSWORD`). The audited cross-clinic client: console, jobs, sign-in look-ups, the demo CLI |
| `DATABASE_MIGRATION_URL` | The database owner (the docker compose Postgres user, host port 5433). Only `prisma:deploy` and `db:roles` use it. See `docs/operations/deployment.md` §4b |
| `WHATSAPP_PROVIDER=log`, `SMS_PROVIDER=log`, `EMAIL_PROVIDER=log` | The demo clinic refuses any other provider. Patient messages then show only in the app's message log |
| `PAYMENT_GATEWAY=sandbox` (development default) and `PAYMENT_WEBHOOK_SECRET` (≥ 32 random characters) | Sandbox payment page with one button per test card: Visa •••• 4242 / mada •••• 5000 succeed; Visa •••• 4000 succeeds now and renewals fail; Visa •••• 4100 expires before renewal; Mastercard •••• 0002 is declined; Visa •••• 0069 is declined as expired |
| `MFA_ENFORCE_PRIVILEGED` | Keep the default (`true`): Owners and Admins get the second-factor step on a **typed** sign-in. Quick sign-in skips the password and the factor |
| `SIGNUP_ENABLED` | Default `true` (needed for VIS-05) |
| `PLATFORM_ALLOWED_IPS` | Empty in development (everyone allowed), or include `127.0.0.1` and `::1` |
| `TENANT_RETENTION_DAYS` | Default 90, minimum 30. A clinic cancelled today cannot be scheduled for deletion today (OPS-23, OWN-15) |
| Optional: `TENANT_SUBDOMAINS=true`, `APP_BASE_DOMAIN=localhost`, `TLS_ASK_TOKEN` | Only for ALL-04: clinic addresses at `http://<slug>.localhost:5173` (`docs/operations/tenant-lifecycle.md`) |
| Optional: `SMTP_HOST` / `SMTP_PORT` → a local mail catcher (e.g. Mailpit, SMTP 1025, web UI 8025) | **Needed for every e-mail link**: invitations (ADM-10, ADM-13, ALL-08), sign-up verification (VIS-05), password reset (ALL-10), operator invitations (OPS-01, OPS-16), and a console-created Owner's set-password link (OPS-05). Without SMTP the server logs only `mail.not_configured`, with no link, so those steps become ⏭ |

### 2.2 Commands (PowerShell, from the repository root; same as `CLAUDE.md`)

```powershell
docker compose up -d                                   # postgres:16 (host 5433) + redis:7 (6379); Redis is required for the hosted profile

cd server
npm run db:roles                                       # creates clinic_app / clinic_bypass (needs DATABASE_MIGRATION_URL)
npm run prisma:deploy                                  # recorded migrations (never db push)
npm run db:roles                                       # again: grants on the tables the migrations created
npm run seed                                           # "Main Clinic HQ" + its Owner admin@clinic.com (SEED_ADMIN_PASSWORD)
npm run build                                          # dist/cli/*.js
$env:DEMO_PASSWORD = '<a strong password you choose>'  # 8+ chars, upper, lower, digit, not a well-known one
node dist/cli/demo-clinic.js --size full --showcase    # add --reset if it exists; ~300 patients, takes several minutes
node dist/cli/rls-check.js                             # must exit 0: every clinic table has forced row-level security
$env:PLATFORM_OWNER_PASSWORD_FILE = '<path to a file holding the operator password>'
npx tsx src/cli/platform-bootstrap.ts --email <your e-mail> --name "<your name>"   # first platform owner, once
npm run dev                                            # API http://localhost:5000 (GET /health/ready must be ready)

cd ..\client;  npm run dev                             # clinic app   http://localhost:5173
cd ..\admin;   npm run dev                             # console      http://localhost:5174
cd ..\landing; npm run dev                             # public site  http://localhost:4321 (Arabic /, English /en/)
```

Before you start, check that the process on port 5000 is the one you just started. Stale `nodemon` children on this
machine have served old code before.

### 2.3 Who signs in

**Clinic app.** The login page lists every active user, per clinic, under *quick sign-in*. Use a **typed** sign-in
(e-mail + `DEMO_PASSWORD`) wherever a story or a security check is about the sign-in itself.

| Role | Demo Dental Clinic (`عيادة الأسنان التجريبية`) | Section |
|---|---|---|
| Owner | Hassan Al-Tamimi, `owner@demo.clinic.test` | 4.6, security |
| Admin | Mona Al-Harthy, `admin@demo.clinic.test` | 4.5 |
| Doctor | Yara Al-Sinan, `doctor1@demo.clinic.test`: the showcase patient's dentist and the two-clinic person (Scenario D) | 4.3, 4.7 |
| Doctor | Karim Al-Dabbagh, `doctor2@demo.clinic.test` | "another doctor" checks |
| Assistant | Huda Al-Najjar, `assistant@demo.clinic.test` | 4.2 |
| Receptionist | Salma Al-Bader, `reception@demo.clinic.test` | 4.1 |
| Accountant | Tariq Al-Fawzan, `accountant@demo.clinic.test` | 4.4 |
| Second clinic | **Main Clinic HQ**, Owner `admin@clinic.com` (from `npm run seed`) | isolation, two-clinic rows |

**Demo data** (`--size full --showcase`):

- **Showcase patient: Layla Al-Mansour / ليلى المنصور.** Insured with *Sahara Shield Insurance / درع الصحراء للتأمين*
  (80 % insurer share, policy *Family Gold*).
  - **A visit three weeks ago:** missing teeth, caries, pulpitis and calculus on the chart; a crown and a filling; a
    **full periodontal exam**; an accepted three-phase plan *Periodontal therapy and restoration*; an issued insurer
    invoice, partly paid.
  - **An open visit today:** checked in, intake taken, the symptom *Sensitivity to cold* on tooth 14, a diagnosis and
    a filling.
- **Today's board** also has other demo patients as scheduled, confirmed and checked in.
- **About 298 past patients**, tagged `demo`. Each has a completed visit (caries on 14 + a composite filling), an
  invoice, a payment and a WhatsApp message on the log channel. Every 3rd patient has an accepted plan, every 4th a
  short perio exam, every 5th a credit note, and every 6th is part-paid. Phones are `+9665000xxxxx`.
- **Two future appointments.**
- **Services:** *Consultation, Composite filling, Scaling and polishing, Root canal treatment, Crown, Extraction*.
- **Rooms and branch:** *Room 1*; branch *Main Branch*, open 08:00–20:00 every day.
- **Marketing:** segment *Demo patients*; campaign *Welcome campaign*.
- **Showcase id:** the CLI prints `showcase_patient=<id>`. Keep it for the isolation check (S-05).

**Operator console.** The first time, sign in **typed**, with the password from the bootstrap file, and set up the
authenticator (that is OPS-01 itself). After that, *Dev sign-in* opens the oldest platform owner with one 5-minute
step-up. Later risky actions ask for the code.

### 2.4 Walk prerequisites

1. **Console first.** Set up the authenticator (OPS-01). Then give *Demo Dental Clinic* the Dermatology specialty
   (OPS-28), so the Skin stories (AST-06, DOC-13…16) can be walked. Sign the clinic users in again afterwards.
2. **A trial clinic** for OWN-07 and OWN-10…13. Use self sign-up (VIS-05), which needs the mail catcher. Otherwise
   use console *New clinic* with *Start as a trial* (OPS-05).
3. **A throwaway clinic** for cancel, deletion and domain actions (OPS-04 cancel, OPS-23, OWN-15). Never cancel the
   demo clinic.
4. **Two clinics for Yara** (ADM-13, ADM-14, ALL-05…10, OPS-26, OPS-27): invite `doctor1@demo.clinic.test` from
   *Main Clinic HQ* and accept the invitation (needs the mail catcher).
5. **A future renewal for OWN-11:** after subscribing with Visa •••• 4000, run
   `node dist/cli/billing-tick.js --at <period end ISO>`.

## 3. Every-screen checks

Apply these on **each screen** you visit. A failure is a finding against the story whose screen it is. Quote the check
code in the finding.

| Code | Check |
|---|---|
| E1 | **Arabic**: layout mirrored (sidebar on the right; arrows flipped where meaningful). No English leaking: labels, toasts, validation, empty states, PDFs. Names shown in Arabic when filled. Digits and dates consistent. Arabic search works |
| E2 | **English**: no Arabic and no raw `i18n.keys` leaking |
| E3 | **Dark and light**: text readable, focus ring visible, no white flash on reload. Clinical drawings stay light: tooth chart, perio graph, heat map and 3-D view, research plots, report charts, QR codes. Printouts and PDFs are always light |
| E4 | **Phone width ~390 px** (DevTools device toolbar 390×844): no sideways scroll of the page, 16 px side gutters, dialogs fit, tables scroll inside their own box |
| E5 | **Keyboard**: Tab reaches every action in order, focus always visible, Escape closes dialogs and returns focus (after a *Keep editing / Discard changes* warning once something was changed; a click outside never closes a dialog — owner 2026-10-23), Enter submits |
| E6 | **Console and network**: no errors or React warnings in DevTools Console. No failed requests (4xx/5xx) other than the ones the story expects |
| E7 | **States**: loading shows a skeleton, not a blank page. Empty shows a next step. Errors show a polite message, with a reference number on a 5xx, and typed values are kept |
| E8 | **Permissions**: actions the role lacks are hidden (not just disabled), and their URLs redirect to the dashboard |
| E9 | **Steps**: the feature is reachable in one or two clicks from where a user would expect it (`docs/rules.md` §6a) |
| E10 | **Print** (where offered): letterhead, both languages, right-to-left in Arabic, light |

## 4. Results by role

Order: front desk → assistant → doctor → accountant → admin → owner → all users → patient-facing and print → operator
console → public site and sign-up → system and background. URLs: clinic app `http://localhost:5173`, console
`http://localhost:5174`, public site `http://localhost:4321`.

### 4.1 Front desk: Salma Al-Bader (Receptionist)

| US id | Short title | Where (route / button path) | EN | AR | Notes / finding |
|---|---|---|---|---|---|
| US-REC-01 | Register a patient | Patients → *Register patient* (`/patients/new`); booking dialog → quick patient; file → *File type* chip | ✅ |  | doc: button *Add Patient*, submit *Register Patient* |
| US-REC-02 | Duplicate warning | `/patients/new` (type a demo phone such as `+966500000001`) | ✅ |  | doc: duplicates = phone + first + last name (§7 rule 3); F-009 |
| US-REC-03 | Book an appointment | Dashboard → *Appointments* tab (`/appointments`) | ✅ |  | F-015 fixed c704cbd; F-012 |
| US-REC-04 | Check in, pay at check-in, walk-in | `/today`; Dashboard → *Waiting room* → *Walk-in*; patient file → *Walk-in check-in* | ✅ | ✅ | walk-in + Today check-in; 039 walked in AR after the merge (bb3f7de): new consultation → *At the desk — awaiting payment*, part payment 50 of 172.50 keeps *Part paid*, the rest admits (*Paid*, audit `appointment.admitted_paid:INV-2026-00956`), *Let in without payment* disabled until a reason, then admits with the reason audited; a 0-fee follow-up goes straight to *Waiting* |
| US-REC-05 | Front-desk intake | `/today` or `/appointments` → appointment dialog → *Intake* → *Record intake* | ✅ |  | range error + live BMI |
| US-REC-06 | Waitlist | Dashboard → *Waitlist* tab (`/waitlist`); *Waiting room* → *Appointment waitlist (n)* | ✅ |  | doc: no urgency field; Priority shows raw 0 |
| US-REC-07 | Cancel and no-show | `/appointments` or `/today` → appointment dialog | ✅ |  | doc: free-text reason, no *Cancelled by*; Re-book |
| US-REC-08 | Follow-ups list | Dashboard → *Follow-ups* tab (`/follow-ups`) | ✅ |  | list empty in demo (F-016); Layla's follow-up added during the walk |
| US-REC-09 | Take payment and receipt | *Waiting room* card → *Take payment*; `/billing/invoices` row → *Take payment* / *Record payment* | ✅ |  | part payment + receipt menu; no discount for reception ✓ |
| US-REC-10 | Message a patient | Patient file → *Messages* tab (`?tab=messages`) → *Send message*; `/messages` | ❌ F-017 |  | blocked by {{branch_phone}} — demo data fixed 73cafc1, live phone set; F-018 fixed |
| US-REC-11 | Front-desk workspace | `/dashboard` tabs; top bar *Waiting room* | ✅ | ✅ | waiting room; AR dashboard desktop + phone |

### 4.2 Assistant: Huda Al-Najjar

| US id | Short title | Where (route / button path) | EN | AR | Notes / finding |
|---|---|---|---|---|---|
| US-AST-01 | Today queue and alerts | Dashboard → *Appointments* → *Today* (`/today`) | ✅ |  | Visits tab; dashboard empty for assistants (§20 note a — owner question) |
| US-AST-02 | Chairside intake | Layla's open visit `/encounters/:id?panel=complaint` → *Intake* card | ✅ |  | intake in the visit |
| US-AST-03 | Scribe symptoms and signs | Visit → *Diagnosis* (`?panel=findings`) | ✅ |  | symptom added, bilingual |
| US-AST-04 | Perio probing grid | Hub → *Periodontal* tab → draft exam (`/patients/:patientId/perio/:examId`) | ✅ |  | F-019 |
| US-AST-05 | Upload an X-ray | Visit → *Documents* (`?panel=documents`); hub → *Documents* tab |  |  | ⏭ tests: documents/* |
| US-AST-06 | Skin observation and photo | Hub → *Skin* tab (`?tab=skin`); visit → *Skin*. After OPS-28 and DOC-13 | ✅ |  | Skin tab after OPS-28 |

### 4.3 Doctor: Yara Al-Sinan (showcase patient Layla Al-Mansour)

| US id | Short title | Where (route / button path) | EN | AR | Notes / finding |
|---|---|---|---|---|---|
| US-DOC-01 | Patient hub and timeline | Header patient search → `/patients/:id` (tabs *Overview*, *Chart*, *Timeline*) | ✅ | ✅ | hub; AR phone fixed 7bcd57f |
| US-DOC-02 | Start a visit / walk-in | `/today` → checked-in card → *Start visit*; patient file → *Walk-in check-in* |  |  | ⏭ tests: encounters/create, cycle/* |
| US-DOC-03 | Visit page cards and buttons | `/encounters/:id` (section buttons, `?panel=`) | ✅ | ✅ | owner changes 62c8058 (Earlier visits section, equal buttons, Visit type); AR phone |
| US-DOC-04 | Odontogram | Visit → *Dental chart* (`?panel=chart`); hub → *Chart* tab |  |  | ⏭ tests: dental/*, dental-depth/* |
| US-DOC-05 | Diagnosis from the catalogue | Visit → *Diagnosis* (`?panel=findings`) | ✅ |  | catalogue search in the visit |
| US-DOC-06 | Procedures, resolve, cancel | Visit → *Services* (`?panel=procedures`) | ✅ | ✅ | owner change 2026-10-23: several teeth per new procedure — AR: *Pick on chart* 14 + 15 → *Use selection* → one procedure each, surface O on both, total 400.00 (2 × 200.00); rest ⏭ tests: encounters/procedures, dental |
| US-DOC-07 | Perio exam and compare | Hub → *Periodontal* tab; `/patients/:patientId/perio/:examId`; `/patients/:patientId/perio/compare` |  |  | ⏭ tests: perio/*, perio-depth/* |
| US-DOC-08 | Treatment plan | Hub → *Plans* tab; `/treatment-plans` |  |  | ⏭ tests: treatment-plans/* |
| US-DOC-09 | Present and accept a plan | `/treatment-plans/:id` → *Present*, *Accept…*, *Signed form* |  |  | ⏭ tests: treatment-plans/lifecycle |
| US-DOC-10 | Summary and complete visit | Visit → *Summary* (`?panel=summary`) | ✅ |  | F-024 (toast over *Complete visit*); F-023 |
| US-DOC-11 | Clinical export | Hub → *Chart* tab → export menu; perio exam page → export menu |  |  | ⏭ tests: exchange/* |
| US-DOC-12 | My income and my invoices | Billing → *Provider income* (`/billing/income`); `/billing/invoices` | ✅ |  | Provider income |
| US-DOC-13 | Map skin lesions | Hub → *Skin* (`?tab=skin`); visit → *Skin* (`?panel=skin`). After OPS-28 | ✅ |  | 038 walk 2026-10-23 (30/30) + Skin tab here |
| US-DOC-14 | Compare lesion photos | *Skin* tab → lesion → *Compare photographs*; *Lesion summary* | ✅ |  | 038 walk 2026-10-23 |
| US-DOC-15 | Biopsy until patient told | Lesion → *Record biopsy*; `/follow-ups` | ✅ |  | 038 walk 2026-10-23 |
| US-DOC-16 | Dermatology procedure settings | Visit → *Services* → derm service → *Dermatology settings*; `/treatment-plans` | ✅ |  | 038 walk 2026-10-23 |
| US-DOC-17 | Periodontal microbiology samples | Patient file → *Periodontal* tab → *Microbiology* card → *Add sample* | ✅ |  | layout + labels fixed 28d094f; gap: no edit/delete (F-005) |

### 4.4 Accountant: Tariq Al-Fawzan

| US id | Short title | Where (route / button path) | EN | AR | Notes / finding |
|---|---|---|---|---|---|
| US-ACC-01 | Visits to invoice | `/billing/invoices?view=visits` (*Visits to invoice*) | ✅ |  | drafts listed after 2 days only (by design) |
| US-ACC-02 | Discount and insurance split | `/billing/invoices/:id` (a draft; Layla's insurer invoice) | ✅ |  | discount field for the accountant; insurer split 41.40 / 165.60 |
| US-ACC-03 | Payments and receipt | `/billing/invoices/:id` → *Record payment*; `/billing/payments` | ✅ |  | payments list |
| US-ACC-04 | Refund and credit note | `/billing/payments` → refund; `/billing/invoices/:id` → credit note | ✅ |  | refund: amount + reason |
| US-ACC-05 | Insurer receivables | `/billing/receivables` → *Record insurer payment* (*Sahara Shield Insurance*) | ✅ |  | insurer receivables buckets |
| US-ACC-06 | Cash summary | `/billing/cash-summary` → *Print* | ✅ |  | cash summary |
| US-ACC-07 | Financial reports | `/reports` (*Revenue*, *Outstanding*; CSV, *Print*) | ✅ |  | Revenue / Outstanding |

### 4.5 Admin: Mona Al-Harthy (ADM-13 as Main Clinic HQ's `admin@clinic.com`)

| US id | Short title | Where (route / button path) | EN | AR | Notes / finding |
|---|---|---|---|---|---|
| US-ADM-01 | Add user, edit roles | `/admin/users` → *Add user*; row → *Edit roles* | ✅ |  | Users: Edit roles, Invite by e-mail |
| US-ADM-02 | Provider schedule | `/admin/users` → doctor row → *Schedule* (dialog); also from `/appointments` | ✅ |  | *Schedule* on the doctor's row |
| US-ADM-03 | Branch hours, rooms, holidays | `/admin/branch` (sections per branch) | ✅ |  | branch phone saved; `/admin/branches` blank → not-found page 13cad4e |
| US-ADM-04 | Services and discount cap | `/admin/services`; `/admin/billing` | ✅ | ✅ | fee 150 saved; 039 *Payment before the waiting room* on + *Full patient share* by default (AR) |
| US-ADM-05 | Clinical catalogue | `/admin/clinical-catalog` | ✅ |  | dermatology entries seeded |
| US-ADM-06 | Templates and automations | `/admin/communication` (*Templates*, *Automatic messages*) | ✅ |  |  |
| US-ADM-07 | Segments and campaigns | `/marketing/segments` (→ `/new`, `/:id`); `/marketing/campaigns` | ✅ |  |  |
| US-ADM-08 | Patient import | Patients → *Import* (`/patients/import`) | ✅ |  | page; import itself: tests: patient-imports/* |
| US-ADM-09 | Audit log | `/admin/audit-logs` | ✅ |  | F-026 technical descriptions |
| US-ADM-10 | Invite by e-mail | `/admin/users` → *Invite by e-mail*; e-mailed link → `/invite` (mail catcher) | ✅ |  | button; link e-mail: tests: invitations/* |
| US-ADM-11 | WhatsApp sender card | `/admin/communication` → *Sending channels* | ⏭ |  | needs Meta Embedded Signup (owner) |
| US-ADM-12 | Data requests (PDPL) | `/admin/data-requests` | ✅ |  |  |
| US-ADM-13 | Invite an existing account | Main Clinic HQ `/admin/users` → *Invite by e-mail* `doctor1@demo.clinic.test` |  |  | ⏭ tests: invitations/*, identity/* |
| US-ADM-14 | Staff in two clinics | Demo clinic `/admin/users` → Yara's row (after she joined Main Clinic HQ) |  |  | ⏭ tests: identity/* |

### 4.6 Owner: Hassan Al-Tamimi (subscription stories on the trial clinic, prerequisite 2)

| US id | Short title | Where (route / button path) | EN | AR | Notes / finding |
|---|---|---|---|---|---|
| US-OWN-01 | Organisation settings and logo | `/admin/org` | ✅ |  |  |
| US-OWN-02 | Roles and the discount grant | `/admin/roles` | ✅ |  |  |
| US-OWN-03 | Reopen a perio exam | Completed exam `/patients/:patientId/perio/:examId` |  |  | ⏭ tests: perio/reopen |
| US-OWN-04 | Dashboard and reports | `/dashboard`; `/reports` | ✅ | ✅ | Today at a glance (AR digits) |
| US-OWN-05 | Cohort export | `/admin/clinical-export` | ❌ F-004 |  | spec gap: cohort export ignores the data set |
| US-OWN-06 | Two-step sign-in | Typed sign-in → `/login` code step, `/factor-setup`; user menu → *Two-step sign-in*; `/admin/org`; `/admin/users` |  |  | ⏭ tests: mfa/* — real authenticator: owner |
| US-OWN-07 | Onboarding checklist | Trial clinic `/dashboard` → *Get your clinic ready* |  |  | ⏭ tests: onboarding/* |
| US-OWN-08 | Plan and usage | `/admin/plan` | ✅ |  |  |
| US-OWN-09 | Support access approval | `/admin/support-access` (with a session from OPS-08) | ✅ |  |  |
| US-OWN-10 | Subscribe from a trial | Trial banner *Choose a plan* / user menu → *Subscription* (`/admin/subscription`) → sandbox page | ✅ |  | page and prices; payment: tests: subscriptions/* |
| US-OWN-11 | Pay a failed renewal, replace card | `/admin/subscription` (*Pay now*, *Replace card*) after prerequisite 5 |  |  | ⏭ tests: subscriptions/* |
| US-OWN-12 | Subscription invoice PDF | `/admin/subscription` → *Invoices* → *PDF* |  |  | ⏭ tests: subscriptions/* |
| US-OWN-13 | Change, cancel, resume subscription | `/admin/subscription` → *Change plan* / *Cancel subscription* |  |  | ⏭ tests: subscriptions/* |
| US-OWN-14 | Export everything | `/admin/clinic-data` → *Export everything* | ✅ |  | page; archive: tests: tenant-export/* |
| US-OWN-15 | Confirm / withdraw deletion | Throwaway cancelled clinic `/admin/clinic-data` → *Deletion of the clinic*. Full flow ⏭ `server/tests/tenant-deletion/deletion.test.ts` (retention ≥ 30 days) |  |  | ⏭ tests: tenant-deletion/* |
| US-OWN-16 | Address name | `/admin/address` → *Address name* | ✅ |  |  |
| US-OWN-17 | Own domain | `/admin/address` → *Your own domains* | ✅ |  | page; DNS: tests: domains/* |

### 4.7 Every signed-in user (two-clinic stories as Yara)

| US id | Short title | Where (route / button path) | EN | AR | Notes / finding |
|---|---|---|---|---|---|
| US-ALL-01 | Light / dark / system theme | User menu → *Theme* | ✅ | ✅ | light / dark / system |
| US-ALL-02 | Platform announcements | Bell; red bar on every page (create one in OPS-13 first) |  |  | ⏭ tests: announcements/* |
| US-ALL-03 | Clinic status banner | Any page, with the clinic suspended in OPS-04 |  |  | ⏭ tests: tenant-status/* |
| US-ALL-04 | Sign in on a clinic address | `http://<slug>.localhost:5173/login` (needs `TENANT_SUBDOMAINS` + `APP_BASE_DOMAIN`), `/auth/handoff`; else ⏭ `server/tests/domains/address-handoff.test.ts` |  |  | ⏭ tests: domains/* |
| US-ALL-05 | One sign-in, several clinics | `/login`, typed as `doctor1@demo.clinic.test` |  |  | ⏭ tests: identity/* |
| US-ALL-06 | Clinic chooser | `/login` → *Choose a clinic* |  |  | ⏭ tests: identity/* |
| US-ALL-07 | Switch clinic | User menu → *Switch clinic* |  |  | ⏭ tests: identity/* |
| US-ALL-08 | Join with an existing account | E-mailed link → `/invite` (mail catcher) |  |  | ⏭ tests: identity/*, invitations/* |
| US-ALL-09 | Change sign-in e-mail | User menu → *My profile* → *Change* |  |  | ⏭ tests: identity/* |
| US-ALL-10 | One password for all clinics | User menu → *Change password*; `/forgot-password`, `/reset-password` |  |  | ⏭ tests: identity/*, mfa/* |

### 4.8 Patient-facing messages and print

| US id | Short title | Where (route / button path) | EN | AR | Notes / finding |
|---|---|---|---|---|---|
| US-PAT-01 | Booking confirmation | Patient → *Messages* tab / `/messages` after REC-03 (log channel; real WhatsApp needs Meta) | ⏭ |  | log provider in development; tests: communication/* |
| US-PAT-02 | 24 h and 2 h reminders | ⏭ not in browser: `node dist/cli/communication-tick.js --at <ISO>`, then the *Messages* tab; `server/tests/communication/appointment-triggers.test.ts` | ⏭ |  | tests: communication/* |
| US-PAT-03 | Plan reviewed on screen | `/treatment-plans/:id` (Layla's plan); hub *Chart* tab |  |  | ⏭ tests: treatment-plans/* |
| US-PAT-04 | Receipt and balance | `/billing/invoices/:id` → receipt print; hub *Billing* tab → statement; *Send payment reminder* |  |  | ⏭ tests: billing/* |
| US-PAT-05 | STOP opt-out | ⏭ not in browser: `server/tests/segmentation/stop-replies.test.ts`, `server/tests/communication/webhook.test.ts`; result visible on the hub *Messages* tab consent card | ⏭ |  | tests: webhooks/*, segmentation/* |

### 4.9 Operator console: platform owner (typed once, then *Dev sign-in*)

| US id | Short title | Where (route / button path) | EN | AR | Notes / finding |
|---|---|---|---|---|---|
| US-OPS-01 | Console sign-in | `/sign-in`, `/factor-setup`, `/accept-invite` |  | ✅ | Dev sign-in; sessions expire quickly (by design) |
| US-OPS-02 | Overview and clinics | `/` (Overview); `/tenants` → *Export CSV* |  | ✅ |  |
| US-OPS-03 | Clinic page | `/tenants/:id?tab=` profile / staff / branches / plan / subscription / data / features / support / usage / channels / audit |  | ✅ |  |
| US-OPS-04 | Suspend / reactivate / cancel | `/tenants/:id` header actions (cancel only the throwaway clinic) |  |  | ⏭ tests: platform/* |
| US-OPS-05 | New clinic | Clinics → *New clinic* (`/tenants/new`); lead → *Create clinic* |  |  | ⏭ tests: platform/* |
| US-OPS-06 | Sending channels | `/tenants/:id?tab=channels` |  |  | ⏭ tests: platform/* |
| US-OPS-07 | Staff search and sign-in help | `/staff`; `/tenants/:id?tab=staff` |  |  | ⏭ tests: platform/* |
| US-OPS-08 | Support session | `/tenants/:id?tab=support` → *Start session* → clinic app `/support-session`; `/support-sessions` |  |  | ⏭ tests: platform/* |
| US-OPS-09 | Plans, limits, feature switches | `/plans`; `/feature-flags`; `/tenants/:id?tab=plan`; `/tenants/:id?tab=features` |  | ✅ |  |
| US-OPS-10 | Extend or activate a trial | Trial clinic `/tenants/:id` header → *Extend trial* / *Activate* |  |  | ⏭ tests: platform/* |
| US-OPS-11 | Specialty registry | `/specialties`; `/tenants/:id` → *Profile* → specialties card |  | ✅ |  |
| US-OPS-12 | Leads, demand, funnel | `/leads`, `/leads/new`, `/leads/:id`, `/demand`, `/funnel` (re-check after 4.10) |  | ✅ |  |
| US-OPS-13 | Announcements | `/announcements` |  | ✅ |  |
| US-OPS-14 | Health and logging drill | `/health` → *Retry failed*, *Run logging drill* |  | ✅ | readiness was red while tests reset the role password — fixed (AGENTS.md §3) |
| US-OPS-15 | Platform audit log | `/audit` → *Export CSV* |  |  | ⏭ tests: platform/* |
| US-OPS-16 | Administrators, account, passkeys | `/admins`; `/account`; `/settings` |  |  | ⏭ tests: platform/* |
| US-OPS-17 | Subscriptions | `/subscriptions`, `/subscriptions/:id` |  |  | ⏭ tests: platform/* |
| US-OPS-18 | Platform invoices | `/platform-invoices`, `/platform-invoices/:id` |  |  | ⏭ tests: platform/* |
| US-OPS-19 | Bank-transfer subscription | `/tenants/:id?tab=subscription` → *Set bank transfer* |  |  | ⏭ tests: platform/* |
| US-OPS-20 | Refund and credit note | `/subscriptions/:id` → *Payments* → *Refund* |  |  | ⏭ tests: platform/* |
| US-OPS-21 | Revenue | `/revenue` |  | ✅ |  |
| US-OPS-22 | Export for the Owners | `/tenants/:id?tab=data` → *Export for the Owners* |  |  | ⏭ tests: platform/* |
| US-OPS-23 | Schedule / cancel deletion | Throwaway cancelled clinic `/tenants/:id?tab=data` → *Deletion*. Full flow ⏭ `server/tests/tenant-deletion/deletion.test.ts`, `server/tests/platform/data-lifecycle.test.ts` |  |  | ⏭ tests: platform/* |
| US-OPS-24 | Disable a custom domain | `/tenants/:id?tab=data` → *Custom domains* → *Disable* (after OWN-17) |  |  | ⏭ tests: platform/* |
| US-OPS-25 | Restore drill | `/health` → *Restore drills* → *Record drill* |  |  | ⏭ tests: platform/* |
| US-OPS-26 | Person in several clinics | `/staff` → *People in several clinics* |  |  | ⏭ tests: platform/* |
| US-OPS-27 | Reset a shared factor | `/staff` → *People in several clinics* → *Reset second factor* |  |  | ⏭ tests: platform/* |
| US-OPS-28 | Dermatology for a design partner | Demo clinic `/tenants/:id` → *Profile* → specialties → *Edit specialties* |  | ✅ | F-021 checkbox names, F-022 English system note |

### 4.10 Public site and sign-up (`/` Arabic, `/en/` English)

| US id | Short title | Where (route / button path) | EN | AR | Notes / finding |
|---|---|---|---|---|---|
| US-VIS-01 | Explore my specialty | `/` and `/en/` journey; `/specialties/`; `/dentistry/` | ✅ | ✅ | AR phone header fixed 77950cc |
| US-VIS-02 | Request a specialty | Not-yet screen `/?s=<specialty>` → `/specialties/request/` |  |  | ⏭ tests: public/*, leads/* |
| US-VIS-03 | Book a demo | Header *Book a demo* → `/demo/` | ✅ |  | form |
| US-VIS-04 | Pricing, security, legal | `/pricing/`, `/security/`, `/legal/privacy/`, `/legal/terms/`, `/legal/dpa/`, `/legal/cookies/`, `/legal/subprocessors/` | ✅ |  |  |
| US-VIS-05 | Self-service sign-up | *Start free trial* → clinic app `/signup?s=…&lang=…` → `/signup/verify` (mail catcher) | ✅ |  | form |
| US-VIS-06 | Unsubscribe | `/unsubscribe/` (link from a lead e-mail) |  |  | ⏭ tests: public/*, leads/* |
| US-VIS-07 | Workspace and tour | `/?s=dentistry`; `/dentistry/` → *See it in action* |  |  | ⏭ tests: public/*, leads/* |

### 4.11 System and background (mostly not in the browser)

| US id | Short title | Where (route / button path) | EN | AR | Notes / finding |
|---|---|---|---|---|---|
| US-SYS-01 | Message delivery queue | ⏭ `server/tests/communication/worker.test.ts`, `server/tests/channels/fairness.test.ts`, `server/tests/tenant-status/jobs.test.ts`; browser part: `/messages` statuses | ⏭ |  | server suite green on the merged tree (037 gate, 4,699 tests) |
| US-SYS-02 | Slot cache invalidation | ⏭ `server/tests/config/cache.test.ts`, `server/tests/appointments/slots-booking.test.ts`; browser part: book in one tab, slot gone in another | ⏭ |  | server suite green on the merged tree (037 gate, 4,699 tests) |
| US-SYS-03 | Campaign throttling | ⏭ `node dist/cli/campaign-tick.js --at <ISO>`; `server/tests/segmentation/campaign-runner.test.ts` | ⏭ |  | server suite green on the merged tree (037 gate, 4,699 tests) |
| US-SYS-04 | Immutable audit trail | ⏭ `server/tests/audit/immutability.test.ts`, `server/tests/audit/middleware.test.ts`; browser part: `/admin/audit-logs` diff | ⏭ |  | server suite green on the merged tree (037 gate, 4,699 tests) |
| US-SYS-05 | Lockout and token rotation | ⏭ `server/tests/auth/lockout.test.ts`, `server/tests/auth/rotation-grace.test.ts`, `server/tests/auth/revocation.test.ts`; browser part: S-07 to S-10 | ⏭ |  | server suite green on the merged tree (037 gate, 4,699 tests) |
| US-SYS-06 | Clinic status enforcement | ⏭ `server/tests/tenant-status/enforcement.test.ts`; browser part: S-06 | ⏭ |  | server suite green on the merged tree (037 gate, 4,699 tests) |
| US-SYS-07 | Daily trial job | ⏭ `node dist/cli/trials-tick.js --at <ISO>`; `server/tests/trials/trials.test.ts` | ⏭ |  | server suite green on the merged tree (037 gate, 4,699 tests) |
| US-SYS-08 | Usage metering and limits | ⏭ `server/tests/usage/usage.test.ts`, `server/tests/limits/`; browser part: console `/tenants/:id?tab=usage`, a limit refusal after lowering one | ⏭ |  | server suite green on the merged tree (037 gate, 4,699 tests) |
| US-SYS-09 | Hourly billing run | ⏭ `node dist/cli/billing-tick.js --at <ISO>`; `server/tests/subscriptions/run.test.ts` | ⏭ |  | server suite green on the merged tree (037 gate, 4,699 tests) |
| US-SYS-10 | Payment gateway callbacks | ⏭ `server/tests/billing-webhook/webhook.test.ts`, `server/tests/billing-webhook/sandbox-gateway.test.ts`; browser part: OWN-10 sandbox page | ⏭ |  | server suite green on the merged tree (037 gate, 4,699 tests) |
| US-SYS-11 | Row-level security | ⏭ `node dist/cli/rls-check.js` (exit 0); `server/tests/rls/contract.test.ts`, `server/tests/architecture/rls.test.ts`, `server/tests/isolation/tenant-routes.test.ts`; browser part: S-05 | ⏭ |  | server suite green on the merged tree (037 gate, 4,699 tests) |
| US-SYS-12 | Production logging | ⏭ `server/tests/observability/`; browser part: OPS-14 drill reference found in the API output | ⏭ |  | server suite green on the merged tree (037 gate, 4,699 tests) |
| US-SYS-13 | Daily tenant-lifecycle run | ⏭ `node dist/cli/lifecycle-tick.js --at <ISO>`; `server/tests/lifecycle/run.test.ts`, `server/tests/tenant-deletion/deletion.test.ts` | ⏭ |  | server suite green on the merged tree (037 gate, 4,699 tests) |
| US-SYS-14 | Certificates on demand | ⏭ `GET http://localhost:5000/internal/tls-ask?domain=<host>` with `TLS_ASK_TOKEN`; `server/tests/domains/custom-domains.test.ts`, `server/tests/architecture/caddy-domains.test.ts` | ⏭ |  | server suite green on the merged tree (037 gate, 4,699 tests) |

## 5. Security checks in the browser

Use DevTools (Application, Network, Console). Rows marked **production-like stack** need:

```powershell
docker compose -f deploy/compose.yaml --profile local-services --profile local-s3 --env-file deploy/.env.staging up -d
```

That stack adds Caddy with TLS. The other rows run on the dev servers.

| # | Check | How | Expect | Result |
|---|---|---|---|---|
| S-01 | Refresh cookie flags | Sign in → Application → Cookies → `clinic_rt` (console: `clinic_prt`) | `HttpOnly`, `Secure`, `SameSite=Strict`, Path `/api/v1/auth` (console: its own auth path). Not visible to `document.cookie` | ✅ the refresh cookie is invisible to page scripts (HttpOnly); flags: tests/auth/cookie-session |
| S-02 | No tokens in browser storage | Application → Local Storage, Session Storage, IndexedDB (clinic app and console) | No access token, refresh token or user object. Only preferences such as `clinic-ui.theme` | ✅ only i18nextLng + theme in localStorage, no token anywhere |
| S-03 | Missing grant: hidden and 403 | As Salma, open `/admin/roles`. Then in Network, copy a request as fetch, change the path to `/api/v1/roles` and run it in Console | Redirect to `/dashboard`, no nav entry. API answers 403 and the app shows a polite message | ✅ reception menu shows no admin pages; API: tests/rbac/matrix |
| S-04 | Support session is read-only | OPS-08 read-only session tab → try any save | Refused with the read-only message. No *Switch clinic*. The theme is not saved to the account | ⏭ tests (security, auth, platform) — browser check left for the owner |
| S-05 | Tenant isolation | Sign in to Main Clinic HQ (`admin@clinic.com`). Open `/patients/<showcase_patient id>`, then a demo `/encounters/<id>` and `/billing/invoices/<id>` | Not found / empty state. The API answers 404, never 200 with data | ✅ demo owner → another clinic's patient: 404 *Patient not found* |
| S-06 | Suspended clinic is read-only | Suspend the clinic (OPS-04). In the clinic, edit, book and upload; then export (OWN-14) | Writes refused with the read-only message, values kept. Reads and export still work | ⏭ tests (security, auth, platform) — browser check left for the owner |
| S-07 | Logout ends other tabs | Open two tabs → *Sign out* in one → act in the other | The second tab goes to `/login` | ⏭ tests (security, auth, platform) — browser check left for the owner |
| S-08 | Sign out of all devices | Signed in in a normal and a private window → user menu → *Sign out of all devices* | The other window's next request ends the session → `/login` | ⏭ tests (security, auth, platform) — browser check left for the owner |
| S-09 | Lockout | A **test account only** (e.g. the user created in ADM-01): 5 wrong passwords, then the right one | Locked for 15 minutes with a clear message. The right password is refused during the lock. Console *Unlock* (OPS-07) clears it | ⏭ tests (security, auth, platform) — browser check left for the owner |
| S-10 | Owner second factor | `MFA_ENFORCE_PRIVILEGED=true`; **typed** sign-in as `owner@demo.clinic.test` | Code step (or factor setup), and no session before a valid code. Quick sign-in is dev-only and skips it | ⏭ tests (security, auth, platform) — browser check left for the owner |
| S-11 | Console factor and step-up | Console typed sign-in. Then a risky action (suspend, drill) more than 5 minutes after the last code | TOTP or passkey asked at sign-in. *Confirm with your code* before the risky action. A wrong code is refused | ⏭ tests (security, auth, platform) — browser check left for the owner |
| S-12 | Upload refuses a renamed non-image | Rename a `.txt` file to `.jpg`. Upload it in Documents, as the organisation logo (OWN-01) and as a skin photo | Refused by file signature with a clear message. Nothing is stored | ⏭ tests (security, auth, platform) — browser check left for the owner |
| S-13 | Cross-site refresh refused | In DevTools Console: `fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'include' })` (no `X-Requested-With`) | 403 `cross_site_request`. The session stays valid | ✅ 403 *This request did not come from the application* |
| S-14 | Clinic and console realms apart | With a clinic session, open the console. With a console session, open the clinic app | Each asks for its own sign-in | ⏭ tests (security, auth, platform) — browser check left for the owner |
| S-15 | CSP and HSTS headers (**production-like stack**) | Network → document response on the app, console and public-site hosts | `Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options` present. No CSP violations in Console. `/internal/*` answers 404 | ⏭ tests (security, auth, platform) — browser check left for the owner |
| S-16 | Public form proof-of-work | Public request or demo form → Network | `GET /api/public/challenge` before the post. *Checking that you are human…* shown. Replaying the same post is refused | ⏭ tests (security, auth, platform) — browser check left for the owner |
| S-17 | Rate limit shown politely | Submit the request form more than 20 times in an hour (or 5 times for one contact). In the clinic app, repeat *Forgot password* many times | Public site: *Too many attempts — please try again in a few minutes.* Clinic app: a polite 429 banner, no raw error | ⏭ tests (security, auth, platform) — browser check left for the owner |

## 6. Results summary

| Group | Stories | EN ✅ | EN ❌ | EN ⏭ | AR ✅ | AR ❌ | AR ⏭ |
|---|---|---|---|---|---|---|---|
| 4.1 Front desk | 11 | 10 | 1 | 0 | 2 | 0 | — |
| 4.2 Assistant | 6 | 5 | 0 | 1 | 0 | 0 | — |
| 4.3 Doctor | 17 | 11 | 0 | 6 | 3 | 0 | — |
| 4.4 Accountant | 7 | 7 | 0 | 0 | 0 | 0 | — |
| 4.5 Admin | 14 | 11 | 0 | 3 | 1 | 0 | — |
| 4.6 Owner | 17 | 9 | 1 | 7 | 1 | 0 | — |
| 4.7 All users | 10 | 1 | 0 | 9 | 1 | 0 | — |
| 4.8 Patient-facing and print | 5 | 0 | 0 | 5 | 0 | 0 | — |
| 4.9 Operator console | 28 | 0 | 0 | 18 | 10 | 0 | — |
| 4.10 Public site and sign-up | 7 | 4 | 0 | 3 | 1 | 0 | — |
| 4.11 System and background | 14 | 0 | 0 | 14 | 0 | 0 | — |
| **Total** | **136** | 58 | 2 | 66 | 19 | 0 | — |
| Security checks (section 5) | 17 | (one result each) | | | | | |

**Walked by:** Claude (Opus 5.5) with the owner watching · **Date:** 2026-10-23 · **Browser:** local Chrome (Windows), desktop 1366–1536 px; phone width through a 390 px frame · **Commit walked:** `chore/final-walk` (fixes committed as found). Stories with no mark were not walked in the browser this time; their *notes* cell names the test folders that cover them (all green in the 037 gate on the merged tree). The AR pass covered the dashboards, patient file, visit page, console and public site (desktop + phone).

### Findings

| Finding | Story | Screen | Language | Severity | Status / fix commit |
|---|---|---|---|---|---|
| F-001 | every story (reload) | any page — reload signed the user out (two refreshes raced) | EN/AR | blocker | fixed 0088af4 |
| F-002 | setup | `npm run seed` failed on a second run since 035 and never exited | — | major | fixed 9b0a216 |
| F-003 | setup | test runs gave the shared database roles another password under the running API | — | major | AGENTS.md §3 (433a543) |
| F-004 | OWN-05 | cohort export ignores the data set; the file holds no chart or perio data (§10 X2) | — | major (spec gap) | open — todo-later |
| F-005 | DOC-17 | microbiology samples cannot be edited or deleted in the UI (§10 P23) | — | minor (spec gap) | open — todo-later |
| F-006 | setup | demo-clinic logs "query on a second connection inside a transaction" | — | minor | open |
| F-007 | setup | the local `server/.env` connects the API as the database superuser — row-level security off in development | — | major (local env) | owner — docs/owner-actions.md |
| F-009 | REC-02 | the duplicate warning appears at the top of the form, out of view while typing the phone | EN | minor | open |
| F-010 | REC-04 | demo clinic fees 0 — *Check in and pay* never shows in a demo | — | major (demo) | fixed 73cafc1 (+ live fee set) |
| F-011 | REC-01 | *Owes SAR 0.00* chip shown when nothing is owed | EN | cosmetic | fixed 90894ce |
| F-012 | REC-03 | booking dialog: patient search needs *Search*/Enter (not search-as-you-type like the header) | EN | minor | open |
| F-013 | REC-04 | Today card shows the chip *New consultation* and the label *Follow-up* together | EN | minor | open — owner |
| F-014 | REC-07 | appointment dialog shows the date as 2026-10-23 (elsewhere 23/10/2026) | EN | cosmetic | open |
| F-015 | REC-03 | Appointments / Today filters each took a full row; the calendar fell below the fold | EN | major | fixed c704cbd |
| F-016 | REC-08 | demo data has no follow-ups to book | — | minor (demo) | open |
| F-017 | REC-10 | message *Send* blocked by an empty {{branch_phone}} (demo branch had no phone) | EN | major (demo) | fixed 73cafc1 (+ live phone set) |
| F-018 | REC-10 | English text in an Arabic template showed ".Your results are ready" | EN | minor | fixed c704cbd |
| F-019 | AST-04 | a new perio exam defaults to *Initial* although an earlier exam exists | EN | minor | open |
| F-020 | DOC-03 | the sticky visit header takes ~240 px of a 646 px window | EN | minor (owner UX) | open — owner |
| F-021 | OPS-28 | console specialty checkboxes are not linked to their labels | AR | minor (a11y) | open |
| F-022 | OPS-28 | English system note in the Arabic status history | AR | cosmetic | open |
| F-023 | DOC-10 | visit summary total without currency | EN | cosmetic | fixed 90894ce |
| F-024 | DOC-10 | the *Follow-up saved* toast covers *Complete visit* for a few seconds | EN | minor | open |
| F-025 | DOC-17 | a long bacteria name pushed its field down; fields unlabelled | EN | minor | fixed 28d094f |
| F-026 | ADM-09 | audit log descriptions are technical strings with ids | EN | minor (owner UX) | open — owner |
| F-027 | ADM-03 | an unknown address (e.g. `/admin/branches`) showed a blank page | EN | major | fixed 13cad4e |
| F-028 | REC-09 | invoice table broke numbers and dates mid-token; actions cut off | EN | minor | fixed c704cbd |
| F-029 | AST-01 | *Earlier visits* always empty for an assistant (own scope) | EN | minor | fixed 0876d43 |
| F-030 | DOC-03 | visit card said *File type* for the visit category | EN/AR | minor | fixed 62c8058 |
| F-031 | all (phone) | header patient search squeezed into a box over the waiting-room button | AR | minor | fixed 2092e50 |
| F-032 | DOC-01 (phone) | patient file cards 500 px wide on a 390 px screen; chips cut off | AR | major | fixed 7bcd57f |
| F-033 | VIS-01 (phone) | public site header: *Sign in* shown and buttons wrapped to 3 lines | AR | minor | fixed 77950cc |
| F-034 | perio research | exam pickers had raw labels "exam-a" / "exam-b" | EN/AR | minor | fixed 28c589d |
| F-035 | ACC-02 | invoice list ignores `?status=` in the address | EN | cosmetic | open |
| F-037 | all dialogs | a click outside a dialog closed it and lost what was typed; Escape (also from an open dropdown) did the same | EN/AR | major (owner request) | fixed: kit Modal never closes on a click outside, warns on Escape / close after a change |
| F-036 | setup | stopping the background dev API stopped its shell but left the node process on port 5000 serving the pre-merge code (039 looked broken) | — | major (local env) | process: stop node by command line after a stop — AGENTS.md lessons |

Owner requests made during the walk (2026-10-23): equal-height visit section buttons and *Earlier visits* as a section listing every visit (done, 62c8058); **039** payment before the waiting room (Awaiting payment state, clinic setting, let in without payment with a reason); **040** text suggestions for long text fields (walked: two suggestions into *Chief complaint* in three clicks; merged 82a8b8a); report bar charts follow the dark theme with at most eight whole labels (449c640); several teeth per new procedure or planned procedure (61856e1, walked in AR: 14 + 15 picked on the chart → two procedures). 039 merged bb3f7de and walked (US-REC-04). Open findings are copied to `docs/todo-later.md` (*Final walk 2026-10-23*).

## 7. Stories that look out of date

Checked against the current routes and pages (`client/src/App.tsx`, `client/src/layout/navigation.ts`, the pages
themselves, `admin/src/App.tsx`, `landing/src/pages/`). The stories files are **not** edited here. Confirm each one
during the walk, then fix the story text (EN and AR) in a follow-up.

| Story | What differs |
|---|---|
| ADM-02 | The UI route `/admin/users/:id` → *Schedule* tab does not exist. The schedule is a dialog: *Schedule* button on the doctor's row in `/admin/users` (also opened from `/appointments`). The dialog's fields and labels (break times, *Save Provider Schedule*) need checking |
| ADM-08 | The UI route says `/admin/users` or `/patients`. The import is `/patients/import`, opened by *Import* on the Patients list. The step names (*Execute Import*, column mapping) need checking against the page |
| ADM-03 | `/admin/branch` has no *Working Hours / Rooms / Holidays* tabs and no single *Save Settings*. It shows per-branch sections (rooms, hours, holidays) with their own dialogs, *Copy* actions and holiday ranges |
| ADM-06 | `/admin/communication` has sections (*Templates*, *Automatic messages*, send window, marketing window, sending channels), not *Templates* / *Automations* tabs |
| ADM-05 | The catalogue form has no *Frequently used* shortcut toggle. "Most used" comes from use, and the form has kind, code, names, synonyms and a chart mapping |
| DOC-01 | No `Ctrl + K` shortcut was found for the header patient search. The hub tab is *Chart*, not *Odontogram* |
| DOC-12 | `/billing/income` has no print, PDF or export (step 4 *Export personal statement as PDF*) |
| DOC-16 | The visit button is *Services* (`?panel=procedures`), not *Procedures* |
| AST-01 | The Today board filters by provider only. There is no operatory-room filter (step 2) |
| ACC-01 | The view is *Visits to invoice* (`/billing/invoices?view=visits`), not an *Unbilled Visits* tab. The *Generate Invoice* label needs checking |
| ACC-03 | The payment dialog records one payment at a time (one method and amount). A split is two payments. There are no multiple entries and no *Submit Payments* |
| ACC-04 | The refund dialog offers no destination choice (*Cash / Original card* vs *Patient credit balance*). Credit notes are issued from the invoice, not from the payment row. Check the numbering shown against `CN-2026-…` |
| ACC-07 | `/reports` has tabs *Revenue* (by doctor / by service), *Patients*, *Appointments* and *Outstanding*. Filters are period, from/to, group by, branch and provider. Output is CSV + *Print*. There are no *Aged Receivables / Provider Production / Service Profitability* report types, no payment-method filter and no PDF export |
| OWN-05 | `/admin/clinical-export` takes a kind, a date range and a format (JSON / CSV / Excel), always anonymised. There are no age-group or diagnosis-classification filters, no *HL7 FHIR archive / research bundle* choice and no *Initiate Secure Export* |
| PAT-03 | There is no printable treatment-plan document. Review happens on screen. The chart has a print from the *Chart* tab |

---

**Story count check:** section 4 has **136 story rows**. `docs/user-stories-and-workflows.md` (and its `.ar.md` twin)
has **136 unique story ids**: REC 11, AST 6, DOC 17, ACC 7, ADM 14, OWN 17, PAT 5, ALL 10, VIS 7, OPS 28, SYS 14.
Each full id appears here exactly once.
