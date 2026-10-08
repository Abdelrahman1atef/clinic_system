# Clinic Management System — SaaS Product Overview

> **Purpose**: one reference that describes the product as it is built today and lays the groundwork for two future
> features the owner will start later: (1) a **SaaS super-admin dashboard** for the platform operator who manages every
> clinic (tenant), and (2) a **public landing page** that markets the product as a SaaS app. **Documentation only — no
> code was changed.**
>
> **As of**: 2026-10-08 · **Base commit**: `39b154a` (`master`, *Merge branch '023-communication-center'*) ·
> **MVP spec**: v1.18 · **Constitution**: 1.1.0
>
> **How to read the labels**
>
> | Label | Meaning |
> |---|---|
> | **Shipped** | Implemented, tested and merged into `master` (feature number given). |
> | **Planned** | In the backlog with a ready prompt (`specs/README.md`): 024, 025, 026. |
> | **Proposed** | Suggested by this document; nothing exists in code or in the MVP spec yet. |
> | **Uncertain** | Not verified in code or depends on outside facts (law, prices, provider terms) — check before relying on it. |
> | **Decision Dn** | A choice the owner has to make; collected in [Appendix A](#appendix-a--decisions-and-open-questions-for-the-owner). |
>
> **Sources read**: `CLAUDE.md`; `docs/mvp-specification-v1.md` (§1–§24, App. A/B); `.specify/memory/constitution.md`;
> `docs/rules.md`; `phases.md`; `docs/status-report.md`; `specs/README.md`; the summaries of `specs/001`–`023/spec.md`;
> `server/prisma/schema.prisma`; `server/src/config/{env,permissions}.ts`; `server/src/app.ts`; `server/src/server.ts`;
> `server/src/modules/{organization,permission,auth,user,patient,…}`; `server/scripts/seed.ts`; `server/src/shared/*`;
> `client/src/App.tsx`; `client/src/layout/navigation.ts`; `client/src/pages/*`; `docker-compose.yml`; both
> `package.json` files; `server/.env.example`; the two hosting research guides at the repository root.

## Table of contents

1. [Product summary](#1-product-summary)
2. [Feature inventory](#2-feature-inventory)
3. [Users and roles](#3-users-and-roles)
4. [Architecture](#4-architecture)
5. [Data model](#5-data-model)
6. [Multi-tenancy today and the gaps for SaaS](#6-multi-tenancy-today-and-the-gaps-for-saas)
7. [Super-admin dashboard — proposed scope](#7-super-admin-dashboard--proposed-scope)
8. [Landing page — content plan](#8-landing-page--content-plan)
9. [Roadmap and next steps](#9-roadmap-and-next-steps)
10. [Glossary and status snapshot](#10-glossary-and-status-snapshot)
- [Appendix A — Decisions and open questions for the owner](#appendix-a--decisions-and-open-questions-for-the-owner)
- [Appendix B — Findings from the code review behind this document](#appendix-b--findings-from-the-code-review-behind-this-document)

---

## 1. Product summary

### What it is

A **bilingual (Arabic / English) clinic management system** delivered as a web application: a React single-page app
(`client/`) talking to a REST API (`server/`, Express + Prisma + PostgreSQL + Redis). It lets a small clinic run its
**entire working day** in one system — the MVP definition of spec §1:

```
Patient → Registration → Appointment → Visit → Diagnosis / Treatment →
Treatment Plan → Invoice → Payment → Follow-up → Notification
```

### Who it is for

| Audience | Fit today |
|---|---|
| **Single-branch dental clinics** in Saudi Arabia and the Gulf | The primary target. Every module is built and tested for this case (Shipped 001–023). |
| **Dental groups with a few branches** | Partly. An organisation can hold several branches (rooms, hours, holidays per branch), but each user works in one primary branch and the app has no branch switcher (spec §6 rule 4 "access to other branches (future)") — see §6.6. |
| **Multi-specialty clinics** | Architecturally prepared: the clinical engine (encounters, findings, procedures) is specialty-agnostic and the dental module plugs in through `server/src/shared/clinical-hooks.ts`. No second specialty module exists. |
| **Hospitals** | Out of scope (spec §23: beds, admission, OR, nursing). The data model does not block it. |

### Bilingual, Arabic-first

- Arabic is the default: `organizations.locale` defaults to `ar`, `patients.preferred_language` defaults to `ar`.
- Every user-visible string goes through `t()` (client) or `req.t()` (server); `en`/`ar` locale parity is enforced by
  tests in both workspaces. The interface mirrors right-to-left with logical CSS utilities (`ms-`, `pe-`, `start-`).
- Names are stored in both scripts (`name_ar`, `first_name_ar`, `middle_name_ar`, `last_name_ar`, catalogue names);
  message templates, PDFs (invoices, receipts, statements, chart and perio reports) and notifications come in both.
- Arabic-Indic digits and the Arabic decimal separator (`٫`) are accepted in numeric fields (intake, perio grid);
  Arabic search folds letter forms (أ/إ/آ → ا, ة → ه, ى → ي) and diacritics (`shared/arabic.ts`).
- Self-hosted **Cairo** typeface (400/500/600/700, SIL OFL).
- Dates are Gregorian (Arabic-Indic digits in Arabic). **No Hijri calendar** today.

### Saudi / GCC focus

| Topic | What is built |
|---|---|
| Currency and time | `organizations.currency` default `SAR` (any ISO 4217 code accepted), `timezone` default `Asia/Riyadh`; amounts formatted in the organisation currency. |
| VAT | Billing settings: `vat_rate` default **15 %**, **citizen exemption** (`vat_exempt_citizens`, applied when the patient's nationality equals the branch country), per-service `vat_exempt`, tax computed per share (patient / insurer). |
| Phone numbers | Canonical E.164 matching with the branch country's dialling code for **SA, AE, KW, QA, BH, OM, EG, JO** (`shared/phone.ts`, mirrored by a SQL `canonical_phone()` and parity-tested). |
| Identity | `national_id` (National ID / Iqama), `nationality` (ISO 3166-1 alpha-2). |
| Insurance | Patient coverage: cash / discount / insurance, company, class, policy, member number, card expiry, co-pay %, medication co-pay %; insurer receivables. Claims submission (NPHIES) is **not** built. |
| Messaging | WhatsApp first (Meta WhatsApp Business Cloud API), SMS gateway, e-mail; a send window (default 08:00–21:00). |
| Clinical coding | ICD-10-CM K00–K14 (202 billable codes) with Arabic names, plus local symptoms, signs and chronic conditions. |
| E-invoicing | **Not built**: ZATCA (Fatoora) e-invoicing / QR was explicitly left out of 022 ("noted as a later step"). |

### Key differentiators (all Shipped unless marked)

1. **Arabic-first, truly bilingual** — not a translated English product: bilingual data, RTL layout, Arabic search,
   Arabic-Indic digit entry, bilingual PDFs and WhatsApp templates.
2. **Real dental depth** — two chart styles (occlusal arch, or anatomical side view with roots plus a five-surface top
   view), 22 condition types with ICDAS per surface, 24 kinds of work, 13 materials, implants, prosthetics,
   orthodontic markers, planned-work layer, *Pick on chart* in every tooth field.
3. **Full periodontal charting** — keyboard-first six-site entry, graph, compare, 2018 staging and grading
   suggestions, recall interval, stability report, microbiology and research statistics (ICC, Bland–Altman).
4. **Built around the front desk** — the *Today* board, intake of vital signs at the desk, follow-up list, payment in
   **4 clicks** from the Today card (022 SC-001), every flow audited for click count (`docs/rules.md` §6a).
5. **Insurance-aware billing** — automatic draft invoice on visit completion, patient / insurer share split, VAT per
   share, receivables per insurer, credit notes, no-charge visits, provider income.
6. **WhatsApp automation with consent** — confirmations, 24 h / 2 h reminders, invoice and follow-up messages, a send
   window, consent checked at sending time, deduplication, delivery receipts.
7. **Security and accountability** — six system roles plus custom roles with scopes, an immutable audit trail of every
   write and sensitive read, rotating sessions, lockout.
8. **Open clinical data** — FHIR R4 export/import (ADA Universal + ISO 3950 tooth coding, LOINC perio observations),
   CSV / Excel / QR, anonymised and cohort exports.
9. **Engineering quality** — about 5,700 automated tests (server 3,670, client 2,057), versioned migrations, a
   permission matrix replayed by tests on every route.

---

## 2. Feature inventory

Every shipped capability, grouped by module. The middle column is written so it can be lifted onto the landing page.
Feature numbers refer to `specs/NNN-*`. Several features still wait for the owner's manual browser walk
(`docs/status-report.md` §4, M21–M29) — take landing-page screenshots after those walks.

### 2.1 Patients and the patient hub

| Capability | User benefit (landing-ready) | Feature |
|---|---|---|
| Registration with first / second / family names in English and Arabic, date of birth, gender, national ID / Iqama, nationality, photo, contact numbers (phone, secondary, WhatsApp), emergency contact (mandatory under 18), referral source | Register a patient once, in Arabic and English, with everything the clinic needs. | 001, 008, 013, 021 |
| Allergies, chronic conditions, medications and tags as pick-or-type bilingual chips | Medical history captured in seconds, stored in both languages. | 008, v1.13 follow-up |
| Duplicate warning on phone + name, with phone numbers matched across local and international formats | Stop duplicate files — even when the number is typed differently. | 008, 013 |
| Search by any identifier (names EN/AR, file number, national ID, e-mail, every phone, date of birth); header search from every page | Find any patient from anywhere in two keystrokes. | 014, 021 |
| Advanced search (nationality, gender, age, tags, city, referral source, status, file type, insurer, last visit) | Filter the patient list the way the clinic thinks. | 008, 021 |
| Patient hub: pinned header (alerts, next appointment, perio status, balance chip) and tabs *Overview, Visits, Appointments, Chart, Periodontal, Plans, Documents, Billing, Messages, Timeline*, each shown only to roles allowed to read it | Everything about the patient one click away. | 021, 022, 023 |
| Allergy / chronic-condition / medication alerts on every clinical page; repeat no-show flag after 3 no-shows | Critical alerts follow the patient to every screen. | 008, 021 |
| Unified, paged timeline (appointments, visits, findings, plans, documents, perio exams, payments, messages, audit) | The patient's story in one scroll. | 008, 021 |
| Per-tooth history (status changes, conditions, work, findings, planned items, perio readings, images) | Everything that ever happened to one tooth, in one list. | 021 |
| File type and insurance coverage with history; expired / expiring cards highlighted | Know who pays before the patient sits down. | 021 |
| Edit patient page; soft delete only (records are never hard-deleted) | Medical records stay complete and recoverable. | 013 |

### 2.2 Appointments, waitlist and the Today board

| Capability | User benefit (landing-ready) | Feature |
|---|---|---|
| Booking rules: branch hours and breaks, holidays, provider schedule, provider and room conflicts (Owner/Admin override), no past bookings, room capacity | A calendar that refuses the bookings that would go wrong. | 007 |
| Available slots and *Next available* (searches 60 days ahead) | Find the next free slot in one click. | 007, 015 |
| Day / week calendar by provider or by room, list view, *My schedule*, shaded unavailable time, **drag to reschedule** | See the day by doctor or by chair, and drag to move a booking. | 007, 013, 015 |
| Status flow Scheduled → Confirmed → Checked-in → In progress → Completed, with cancel (reason required), no-show (counter), check-in straight from Scheduled, rebooking a past appointment, reschedule as a linked cancel + create | Every appointment's history is clear and nothing is lost on a reschedule. | 007, 013, 021 |
| Waitlist (Waiting → Contacted → Booked, auto-expiry) with booking straight from an entry | Fill cancellations from the waitlist. | 007, 015 |
| Register a new patient inside the booking dialog | Book a first-time caller without leaving the calendar. | 015 |
| Booking type pre-filled as new consultation or follow-up (follow-up window per organisation, default 14 days) | The right visit type, without thinking about it. | 021 |
| **Today board** — *Not arrived / Waiting / In chair / Done / No-show-Cancelled*, refreshed every minute, today's statistics, pre-visit patient panel, billing-state chips; the home page of every user who reads appointments | The whole clinic day on one board. | 021, 022 |
| Walk-in visits create their own appointment automatically | Walk-ins are tracked like everyone else. | 021 |

### 2.3 Visits (encounters), guided visit, intake and follow-ups

| Capability | User benefit (landing-ready) | Feature |
|---|---|---|
| Visit opened from a checked-in appointment or as a walk-in; providers only; `ENC-` numbering; notes saved explicitly and never lost (kept through other saves, leave prompt) | Clinical notes that never disappear. | 009, 013 |
| **Guided visit**: sticky step bar *Complaint → Findings → Chart → Procedures → Plan → Summary* with completion ticks that never block *Complete visit*; summary with soft warnings | A visit flow that guides without getting in the way. | 018 |
| Procedures priced from the service catalogue (price snapshot), quantity, discount, tooth and surfaces, kind of work, material, *Resolves conditions*; cancel a procedure | Charting and charging in the same move. | 009, 010, 021 |
| Pinned patient strip; *Next steps* after completion (book follow-up, back to Today, print visit summary, create / open invoice) | The next action is always on screen. | 021, 022 |
| Visit category fixed at start (new consultation / follow-up) and *Treatment finished* (case closed) | Fair consultation fees, applied automatically. | 021 |
| **Front-desk intake**: blood pressure, pulse, respiratory rate, temperature, SpO₂, blood glucose (fasting / random), weight, height, BMI computed; range checks; recorded on the appointment or in the visit as one record | Vitals taken at the desk appear in the doctor's visit with no re-typing. | 020 |
| **Follow-up list**: requested follow-ups with booked / not booked / overdue state, provider filter, *Book follow-up* in 3 clicks; follow-up editable after completion | No follow-up falls through the cracks. | 020, 021 |
| Reopen a completed visit (Owner/Admin), cancel a visit (its appointment returns to Checked-in) | Mistakes can be corrected — with a full audit trail. | 009, 021 |

### 2.4 Dental chart — Basic and Advanced

| Capability | User benefit (landing-ready) | Feature |
|---|---|---|
| Chart created automatically at the first visit — adult, child or mixed dentition; Universal / FDI / Palmer labels, remembered per user | Works the way your dentists already number teeth. | 010, 014 |
| Conditions per surface (M, O, D, B, L, I): 22 types incl. caries with **ICDAS 0–6 and radiographic depth**, secondary caries, pulpitis (reversible / irreversible), periapical lesions, resorption, peri-implantitis, open contacts | Diagnostic detail a specialist would expect. | 010, 021 |
| Existing work drawn by kind — fillings, sealants, inlays, crowns, veneers, root canals, posts, bridges, implants, healing abutments, attachments, dentures, overdentures (24 kinds, 13 materials with colours) | The chart shows what is in the mouth at a glance. | 010, 021 |
| Planned work drawn dashed, with an *Existing / Planned / Both* view | See today's mouth and the treatment plan on one chart. | 011 |
| **Two chart styles per user**: *Basic* occlusal arch, or *Advanced* anatomical side view with roots + five-surface top view | Teeth that look like teeth. | 016 |
| Multi-select, quick filters (upper, lower, quadrants, anterior, posterior), bulk condition / status, *Treat* from the chart, *Plan* from the chart, presets (primary / mixed dentition, edentulous arch, prosthetic spans) | Chart a full mouth in minutes. | 010, 015, 021 |
| Implant status, mobility, orthodontic markers (bracket, band, drift, rotation), missing-tooth detail, contradiction warnings | Nothing important needs a free-text note. | 021 |
| Coded finding suggestions derived from the chart (rule table to ICD-10-CM) | Diagnoses coded without searching for the code. | 021 |
| *Pick on chart* in the procedure, planned-procedure and document dialogs | Choose teeth by clicking them, not by typing numbers. | 016 |
| X-ray / photo markers on teeth and a tooth documents card | Open the X-ray from the tooth. | 012, 015 |
| Keyboard navigation, touch and pinch zoom, pulp / bone / ortho layers, hidden wisdom teeth, written summary by jaw / quadrant / sextant | Fast for power users, readable for everyone. | 021 |
| Chart printed as PDF, saved as PNG / SVG, filed to documents | Share the chart with the patient or a colleague. | 021 |

### 2.5 Clinical findings catalogue

| Capability | User benefit (landing-ready) | Feature |
|---|---|---|
| Per-organisation bilingual catalogue: 289 seeded entries (202 billable ICD-10-CM K00–K14 codes + 87 local symptoms, signs and chronic conditions), synonyms, Arabic-folded search, most-used list | Search diagnoses in Arabic or English and get the code. | 017 |
| Findings with a kind (diagnosis / symptom / sign / chronic condition), certainty (suspected / provisional / confirmed), laterality and teeth | Structured findings, not free text. | 017, 021 |
| A chronic-condition finding is added to the patient's record in the same change | Medical history stays up to date by itself. | 017 |
| Assistants record symptoms and signs on the branch's open visits | The assistant prepares, the doctor diagnoses. | 017 |
| *Add to chart* for findings mapped to a condition or tooth status | One finding, one click, on the chart. | 017 |
| Administration page: clinic entries, edit Arabic names, deactivate (never delete) | The catalogue speaks the clinic's language. | 017 |

### 2.6 Treatment plans

| Capability | User benefit (landing-ready) | Feature |
|---|---|---|
| Plans → phases → planned procedures; Draft → Presented → Accepted → In progress → Completed (or Cancelled); `TP-` numbering | Present a clear, phased plan to every patient. | 011 |
| Prices locked after acceptance; changes after presentation need Owner/Admin | Accepted prices stay accepted. | 011 |
| Acceptance recorded as verbal or signed, the signed consent form filed from the Accept dialog | Consent on file in the same step. | 011, 015 |
| A visit procedure linked to a planned item completes it and advances the plan; automatic correction if it is cancelled | Plans track themselves as work is done. | 011 |
| Amendments as new versions linked to the original | Change the plan without losing the history. | 011 |
| Plan teeth in bulk from the chart; plan invoices (whole plan, a phase or chosen items) with billed / paid / remaining | Bill a plan in phases. | 011, 022 |

### 2.7 Periodontal charting and research analytics

| Capability | User benefit (landing-ready) | Feature |
|---|---|---|
| Dated exams (initial, re-evaluation, maintenance, custom); six sites per tooth: probing depth, gingival margin, bleeding, suppuration; mobility and furcation; attachment level computed | A complete periodontal chart, not a spreadsheet. | 019, 021 |
| **Keyboard-first entry grid** in standard probing order (also Bern, right-to-left or custom), passes or pairs, `+` for 10–15 mm, Arabic-Indic digits, per-tooth autosave that never loses typed values; optional browser voice dictation (organisation opt-in) | Chart a full mouth with the keyboard, without losing a value. | 019, 021 |
| Indices: plaque (O'Leary), plaque / gingival index, implant mPI / mBI, recession set (keratinised width, Miller class, Cairo type computed) | Every index your periodontist asks for. | 021 |
| Graph drawn on the tooth artwork, summary, compare two exams (2 mm changes flagged), history heatmap and time-lapse, copy from the previous exam | See whether the gums are getting better. | 019, 021 |
| **2018 classification suggestion** (stage, grade, extent) with the reason behind each value, risk factors, **recall interval** (Ramseier 2019), printable stability report in English or Arabic | Staging and recall suggested from the measurements. | 021 |
| Microbiology panel (12 bacteria, compare two samples) | Lab results next to the chart. | 021 |
| Research: root-surface areas, examiner calibration (ICC, Bland–Altman), change statistics, 3D view with glTF export | Ready for teaching clinics and research. | 021 |

### 2.8 Documents and imaging

| Capability | User benefit (landing-ready) | Feature |
|---|---|---|
| Upload JPEG, PNG, PDF, DICOM, TIFF up to 20 MB, type detected from the file's content, several files queued with retry | Drag in X-rays and reports — the system checks them. | 012, 013 |
| Categories (X-ray, lab report, prescription, consent form, photo, scan, report, other), teeth on X-rays and photos, private documents (providers and Owner/Admin only) | Every image in its place, private ones protected. | 012 |
| Preview of images and PDFs (DICOM / TIFF download only), archive / restore with *Undo*, link to a visit, timeline entries | Nothing is deleted by accident. | 012, 015 |
| Generated reports filed as documents | The printed chart is part of the record. | 021 |

### 2.9 Clinical data exchange and reports

| Capability | User benefit (landing-ready) | Feature |
|---|---|---|
| Export a patient's chart and perio exams as **HL7 FHIR R4** (ADA Universal + ISO 3950 tooth coding, LOINC perio panel 86603-8), CSV, Excel; one exam as JSON or a **QR code** | Your clinical data is yours — in open formats. | 021 |
| Anonymised exports (doctors: own patients) and anonymised cohort export (Owner/Admin) | Share data for research without identifying patients. | 021 |
| FHIR import with preview, mismatch warning, accept per item, apply / discard (audited) | Bring a chart from another system. | 021 |
| Bilingual PDF reports produced in the browser: chart, perio exam, visit, stability report, invoice, receipt, credit note, statement, cash summary — each audited as a print | Professional printouts in Arabic or English. | 021, 022 |

### 2.10 Billing and payments

| Capability | User benefit (landing-ready) | Feature |
|---|---|---|
| Service catalogue with categories, codes, prices, VAT-exempt flag, line kind, dental kind; 23 default dental services seeded per branch | Start with a ready dental price list. | 022 |
| Billing settings: VAT rate (15 % default), citizen exemption, default consultation and follow-up fees, payment terms; per-provider fees | Your fees, your VAT rules. | 022 |
| **Automatic draft invoice** when a visit is completed (consultation by visit category + procedures); **no empty drafts** — free follow-ups and work covered by a plan are marked *No charge*; *Visits to invoice* view | Every visit is billed or explained. | 022, bugfix/no-charge-visits |
| Coverage split per line: patient share vs insurer share (co-pay, medication co-pay, discount files), VAT per share, expired card billed as cash with a warning | Insurance co-pay worked out for you. | 022 |
| Issue with yearly numbering `INV-YYYY-00001` (no gaps), partial payments (cash, card, bank transfer, other), refunds, cancellation rules, credit notes `CN-YYYY-00001`, credit due | Clean, sequential invoices and a clear trail for every correction. | 022 |
| Insurer receivables with ageing, insurer payments allocated to invoices | Know what each insurance company owes. | 022 |
| Overdue detection (hourly job), patient balance in the hub header, Overview, *Billing* tab and booking warning | Outstanding balances are never a surprise. | 022 |
| Daily cash summary by method and receiver; provider income (doctors see only their own) | Close the day in minutes; doctors see their numbers. | 022 |
| Payment in **4 clicks** from the Today card (*Open invoice → Issue → Record payment → Save*) | Take payment while the patient is still at the desk. | 022 |

### 2.11 Communication center

| Capability | User benefit (landing-ready) | Feature |
|---|---|---|
| Message templates per type, channel and language (24 bilingual defaults per organisation), placeholders checked per type, approved WhatsApp template names | Professional messages in Arabic and English from day one. | 023 |
| Manual messages with live preview from the hub, an appointment, an invoice, the *Billing* tab and the follow-up list; channel fallback when the patient opted out | Message a patient in 2–3 clicks from where you are. | 023 |
| Six automations: booking confirmation, 24 h reminder, 2 h reminder, invoice issued, invoice overdue, follow-up due — send window, deduplication, switching on never floods past events | Fewer no-shows without lifting a finger. | 023 |
| Consent per channel (WhatsApp, SMS, e-mail) and marketing, checked at sending time | Respect each patient's preferences automatically. | 023 |
| Send worker with retries (1, 2, 4 min), *skipped* reasons, *Resend*; branch *Messages* log and the hub *Messages* tab | Every message tracked: sent, delivered, read or why not. | 023 |
| WhatsApp delivery and read receipts through a signed webhook | Know the reminder was read. | 023 |
| Staff notifications in the bell (appointment changes for the provider, failed messages, daily failed summary) next to derived alerts (patients waiting, recalls and follow-ups due, coverage expiring) | The team hears about what matters. | 021, 023 |
| Channel drivers: Meta WhatsApp Cloud API, HTTP SMS gateway, SMTP e-mail, a log driver for development | Works with the providers clinics already use. | 023 |

### 2.12 Clinic workspace and administration

| Capability | User benefit (landing-ready) | Feature |
|---|---|---|
| Clinic dashboard: my card (photo, role, staff number, room, specialty), today's statistics, patient search, waiting list | Each team member starts the day on their own dashboard. | 021 |
| Organisation settings: names EN/AR, contacts, tax ID, licence, currency, time zone, language, patient number prefix, follow-up window, voice dictation, logo | Your clinic's identity everywhere. | 001, 008, 021 |
| Branches, rooms, weekly working hours (copy to other days), holidays (date ranges, copy from another branch), single main branch | Set up a branch in a few steps. | 006, 015 |
| Users: roles, staff number, default room, photo, provider flag, specialty, licence, fees, weekly schedule | Staff records in one place. | 003, 007, 021, 022 |
| Insurance companies list (Owner, Admin, Accountant) | One clean list of payers. | 021 |

### 2.13 RBAC, audit, sessions and security

| Capability | User benefit (landing-ready) | Feature |
|---|---|---|
| Six system roles and custom roles (copy from an existing role), editable resource × action matrix with scopes, owner safety rails (last owner, owner grants fixed) | Everyone sees exactly what their job needs. | 003, 015 |
| Permission-aware interface: menus, tabs and buttons appear only when the role may use them; the API enforces the same rules on every request | No dead buttons, no data leaks through the UI. | 003, 013 |
| **Immutable audit log** (database trigger refuses updates and deletes): every write, sign-in / sign-out, sensitive reads, exports and prints with before / after values (never passwords); filters, entity and user history | Who did what, when — for every record. | 004, 013 |
| 15-minute access token, 7-day rotating refresh token, sign out of all devices, lockout after 5 failures for 15 minutes, single-use 60-minute reset link that signs the user in | Bank-style sessions without bank-style friction. | 005, 013, 015 |

### 2.14 Per-user preferences, design system and usability

| Capability | User benefit (landing-ready) | Feature |
|---|---|---|
| Preferences stored on the account: last booking source, tooth notation, chart work view, 12 / 24-hour time, chart style, perio probing order and entry mode, index rows, graph mirror, hidden wisdom teeth, chart layers, summary grouping, collapsed sidebar, voice dictation | The system remembers how each person works — on any computer. | 014, v1.8, 016, 021 |
| Design system on Tailwind 4 tokens and Cairo: about 30 kit components (Button, Input, Select, Modal, Table, Tabs, Combobox, StepBar, SegmentedControl, FileTrigger, TimeField, …), developer gallery in EN/AR | A consistent, calm interface on every screen. | 002, 014–018 |
| Step-audit-driven shortcuts: header patient search, one-click choices, context carried between screens, row actions, *Save and add another*, return to the page after a session expiry, unsaved-changes prompt | Fewer clicks for every daily task. | 013, 014, 015 |

### 2.15 Planned (not built)

| # | Feature | Spec | What it adds | Status |
|---|---|---|---|---|
| 024 | segmentation-consent | §14 | Saved segments (filter JSON: gender, age, city, tags, referral source, registration / last visit dates, total visits, outstanding balance, marketing opt-in), preview, CSV export, **bulk send** to `marketing_opt_in` patients. The consent record itself already shipped with 023. | Planned (spec being written elsewhere) |
| 025 | reporting-dashboard | §15 | Daily dashboard metrics (today's appointments, waiting, completed, cancelled, no-shows, new patients, today's revenue, outstanding), revenue by date / doctor / service / method, appointment and patient reports, Redis caching; doctors see summary only, accountants financial only. | Planned (branch exists, spec being written elsewhere) |
| 026 | pilot-readiness | §22, §24 Phase 6 | End-to-end critical path, performance, Redis caching completion, security audit, demo data seed, deployment configuration, user guide, real clinic pilot. | Planned |

---

## 3. Users and roles

### 3.1 The six system roles

Every organisation is born with these roles (`SYSTEM_ROLES` in `server/src/config/permissions.ts`), re-provisioned
at every boot (`provisionAllOrganizations`). System roles cannot be deleted; their grants can be edited (except the
Owner's, which always hold every catalogue pair through `syncOwnerGrants`).

| Role (slug) | Who | Typical day |
|---|---|---|
| **Owner** (`owner`) | Clinic owner / managing partner | Everything, including organisation settings (the only role with Organization Write), voice-dictation switch, logo. |
| **Admin** (`admin`) | Clinic manager | Everything except organisation-level settings: users, roles, branches, catalogue, prices, templates, audit log, approvals (double-booking override, plan changes, perio reopen). |
| **Doctor** (`doctor`) | Dentist / provider (`is_provider`) | Own appointments and visits, findings, chart, perio, treatment plans, procedures, messages to own patients, own income. |
| **Assistant** (`assistant`) | Dental assistant / hygienist | Reads the clinical record, records symptoms and signs and intake on the branch's open visits, perio entry, documents. |
| **Receptionist** (`receptionist`) | Front desk | Patients, appointments, waitlist, intake on the appointment, follow-up list, invoices (prepare / issue), payments, messages. No clinical access. |
| **Accountant** (`accountant`) | Accounts | Invoices (incl. cancel, credit notes, insurer payments), payments and refunds, insurance companies, financial reports (025). Patients read-only. |

### 3.2 Custom roles

- Created by Owner/Admin (Roles Write) on *Administration → Roles & permissions*, optionally as a **copy of another
  role** (same grants and scopes, 015).
- Edited in a resource × action matrix with a scope per cell; several roles' edits can be saved at once; the page
  warns before leaving with unsaved changes.
- A user holds one or more roles; the most permissive scope wins when roles overlap (`SCOPE_RANK`).
- Grants are resolved **from the database on every request**, so a role change or a deactivation applies at once
  (no re-login). Rails: the last active owner cannot be removed; only owners grant the owner role.

### 3.3 Scopes

| Scope | Spec mark | Meaning in code |
|---|---|---|
| `all` | (no mark) | Full access within the organisation (or the user's branch for branch-scoped lists). |
| `own` | (a) | Own records only — a doctor's own appointments, visits, follow-ups; own patients for anonymised export. |
| `summary` | (b) | Limited view — doctors' invoices / balance (summary figures), doctors' message history without payment texts; the receptionist's full read of plans. |
| `financial` | (c) | Financial reports only (the accountant's Reports Read, used by 025). |

The scope reaches controllers as `req.permission.scope`; the client receives `permissions` and `scopes` in the login
payload and hides what the role cannot use (`hooks/usePermissions.ts`), while the API re-checks every request.

### 3.4 Permission matrix (summary of the 57 pairs over 24 resources)

`r` read, `c` create, `u` update, `d` delete, `w` write. A scope in brackets narrows the grant. Source:
`PERMISSION_MATRIX` in `server/src/config/permissions.ts` (spec §20 transcribed), replayed by
`server/tests/rbac/matrix.test.ts`.

| Resource | Owner | Admin | Doctor | Assistant | Receptionist | Accountant |
|---|---|---|---|---|---|---|
| organization | r w | r | — | — | — | — |
| branches | r w | r w | r | r | r | r |
| users, roles | r w | r w | — | — | — | — |
| patients | r c u d | r c u d | r | r | r c u | r |
| appointments | r c u d | r c u d | r(own) c u(own) | r(own) | r c u d | — |
| encounters | r c u, findings, intake | same | r(own) c u(own), findings(own), intake(own) | r(own), findings, intake (open visits of the branch) | intake (through the appointment only) | — |
| follow_ups | r | r | r(own) | — | r | — |
| dental_chart | r w | r w | r w | r | — | — |
| perio_chart | r w reopen analyze | same | r w analyze | r w | — | — |
| microbiology | r w | r w | r w | r w | — | — |
| clinical_catalog | r w | r w | r | r | — | — |
| insurance_companies | r w | r w | r | r | r | r w |
| treatment_plans | r w | r w | r w | r | r(summary = full read) | r |
| services | r w | r w | r | r | r | r |
| invoices | r c u | r c u | r(summary) | — | r c | r c u |
| payments | r c refund | r c refund | — | — | r c | r c refund |
| documents | r upload | r upload | r upload | r upload | upload | — |
| messages | r send | r send | r(summary) send | — | r send | — |
| message_templates | w | w | — | — | — | — |
| segmentation (024) | r w | r w | — | — | — | — |
| reports (025) | r | r | r(summary) | — | — | r(financial) |
| audit_logs | r | r | — | — | — | — |
| clinical_data | export, export_anonymised, export_cohort, import | same | export_anonymised(own) | — | — | — |

Self-service (no grant needed): own preferences, own alerts, own notifications, own photo. Public: sign-in, refresh,
forgot / reset password, `/health`, the signed WhatsApp webhook.

---

## 4. Architecture

### 4.1 Stack (versions from the `package.json` files)

| Layer | Technology |
|---|---|
| Runtime | Node.js — **Uncertain** exact version: no `engines` pin or `.nvmrc`; the 023 plan names Node 24 (global `fetch` used by the channel drivers). |
| API | Express ^5.2.1, TypeScript ^5.9.3 (`commonjs`, `tsc` → `dist/`), express-validator ^7.3.2 |
| Database | PostgreSQL 15 (`postgres:15-alpine`), Prisma ^5.22.0 (CLI is a runtime dependency for `migrate deploy`) |
| Cache / jobs | Redis 7 (`redis:7-alpine`), ioredis ^6.0.0, BullMQ ^6.3.8 |
| Auth | jsonwebtoken ^9.0.3, bcryptjs ^3.0.3 |
| Files / mail | multer ^2.4.0, nodemailer ^10.0.10 |
| Logging / i18n | winston ^3.19.0; i18next ^26.4.2 + i18next-fs-backend + i18next-http-middleware |
| Client | React ^19.2.8, react-router-dom ^7.18.4 (data router), Vite ^8.3.0, Tailwind CSS ^4.3.3 (`@theme` tokens), TypeScript ~6.0.2, axios ^1.20.0, lucide-react, react-i18next ^17 |
| Client extras (lazy chunks) | @react-pdf/renderer ^4.9.0 (PDFs), three ^0.180.0 (3D perio), qrcode-generator, write-excel-file |
| Tests | Jest 30 + ts-jest + Supertest 7 (real `clinic_system_test` DB, Redis DB 1); Vitest 3 + React Testing Library 16 + jsdom 26 |
| Lint | oxlint ^1.81 in both workspaces |
| Local infra | `docker-compose.yml`: Postgres on host port **5433**, Redis on 6379 |

### 4.2 Monorepo layout

```
clinic_system/
├── server/                      Express API
│   ├── src/app.ts, server.ts    app + entry (DB connect, provisioning, Redis ping, workers, schedulers)
│   ├── src/config/              env, db, redis, i18n, logger, permissions (spec §20 in code), locales/{en,ar}
│   ├── src/middleware/          auth, role (requirePermission / requirePermissions / requireAnyPermission), audit, error, validate
│   ├── src/modules/<m>/         40 modules × routes / controller / service / repository / validator / constants
│   ├── src/shared/              pure rules and ports: billing-math, perio, intake, phone, teeth, storage, channels, queue, cache, rate-limit, …
│   ├── src/utils/response.ts    the only place that writes HTTP responses
│   ├── prisma/                  schema.prisma (51 models, 76 enums) + 28 migrations
│   ├── scripts/                 seed.ts, copy-locales.cjs
│   └── tests/                   187 Jest suites
├── client/                      React SPA
│   ├── src/api/                 one axios instance (client.ts) + endpoint helpers per resource
│   ├── src/components/ui/       design-system kit; other component folders per domain
│   ├── src/pages/               38 route-level pages (+ dev gallery)
│   ├── src/reports/             react-pdf report documents
│   ├── src/styles/              tokens.css, fonts.css, base.css, effects.css
│   └── src/test/                211 Vitest files
├── docs/                        MVP spec, rules, status report, audits, this document
├── specs/NNN-*/                 Spec Kit artefacts per feature (001–023)
├── .specify/                    constitution, templates, scripts
├── docker-compose.yml
└── hosting_guide.md, complete-saas-deployment-hosting-guide.md   (hosting research, 2026-09-28)
```

### 4.3 Layering and seams

- **Routes → controller → service → repository.** Prisma only in repositories (architecture test), a validator on
  every write, every response through `utils/response.ts` (architecture test), shared logic in `src/shared/`.
- **Registration seams** keep modules decoupled — useful for SaaS features later:
  `shared/clinical-hooks.ts` (dental and plan hooks into visits), `registerTimelineSource`,
  `registerSummarySource`, `registerToothHistorySource` (patient module), `registerAlertSource`
  (`user/user.alerts.ts`, the bell), `registerFollowUpSource`, `registerPlannedWorkSource`.
- **Pure rules mirrored on the client** and tested against one JSON fixture each (billing math, perio, intake,
  message placeholders, Arabic folding).

### 4.4 Request pipeline (`server/src/app.ts`)

```
cors()  →  i18n (Accept-Language / ?lng)  →  /api/v1/webhooks (raw body, signature-checked, not audited)
        →  express.json  →  auditLog (snapshot → response → diff → queue)
        →  /health (public)  →  /api/v1/<module> routers: authenticate (JWT) → requirePermission → validators → controller
        →  /api/v1/dev/* (only DEV_QUICK_LOGIN=true AND NODE_ENV=development)
        →  notFoundHandler → errorHandler (envelope, no stack in production)
```

**API envelope** (constitution V): `{ status, message, data }` on success, `{ status, message, error }` on failure,
messages translated per request. The client's `api/client.ts` unwraps it, sends `Accept-Language` and the bearer
token, and does a single-flight refresh on 401.

### 4.5 Authentication

- Login → 15-minute JWT (payload: `id`, `email`, `branch_id`, `organization_id`, `roles`) + 7-day opaque refresh token
  stored in Redis (`refresh:<token>`, per-user index `refresh:user:<id>`), rotated on every refresh, reuse rejected.
- Lockout: `login:fail:<user>` / `login:lock:<user>` (5 failures → 15 minutes, 423). Reset tokens `reset:<token>`
  (60 minutes, single use). Without `SMTP_HOST` the reset link is written to the server log.
- The login payload carries the user, roles, effective permissions and scopes, preferences, the organisation's name
  and the default room.

### 4.6 Queues and scheduled jobs (BullMQ on Redis)

Queue names are suffixed by environment (`queueName(base) = base-NODE_ENV`), so tests never touch development jobs.
Workers and schedulers start only from `server.ts` (never under Jest).

| Queue | Job(s) | Schedule / behaviour | Source |
|---|---|---|---|
| `audit-<env>` | persist an audit entry | Every audited request enqueues; in-process worker, concurrency `AUDIT_QUEUE_CONCURRENCY` (5); direct-write fallback when Redis is down | `modules/audit/audit.queue.ts` |
| `billing-<env>` | `billing:overdue` | Cron `5 * * * *` (hourly) — marks overdue invoices per organisation's own date | `modules/billing/billing.queue.ts` |
| `messages-<env>` | `message:send` | One job per message (`jobId` = message id), 4 attempts, exponential backoff 1 / 2 / 4 min, concurrency 5, limiter 20 provider calls / s; stale queued messages re-enqueued at boot | `modules/message/message.queue.ts` |
| `communication-<env>` | `communication:tick`, `communication:cleanup` | Tick every minute (`* * * * *`) over **every organisation**: the six automations, send window, dedup; cleanup daily 03:20 (read notifications > 90 days) | `modules/communication/communication.queue.ts`, `communication.triggers.ts` |

### 4.7 Redis uses

Refresh sessions; lockout counters; reset tokens; BullMQ queues; read-through caches (`shared/cache.ts`: patient
profile 5 min, patient search 2 min, appointment day lists and slots 60 s, invalidated on writes and on hours /
holiday changes); manual-message rate limits (`shared/rate-limit.ts`: 30 per user per minute, 10 per patient per
day); notification unread count (1 min); daily failed-summary marks. **The API refuses to start without Redis.**

### 4.8 File storage

- `shared/storage.ts` defines a `FileStorage` port (`put` / `open` / `remove`); the only implementation is
  `LocalFileStorage` under `UPLOAD_DIR` (atomic `.part` + rename, refuses keys outside the root).
- Keys are already **organisation-prefixed**: documents `{organization_id}/{patient_id}/{year}/{document_id}{ext}`;
  images (logo, staff and patient photos, ≤ 2 MB JPEG/PNG) `images/{organization_id}/{kind}/{owner}-{uuid}{ext}`.
- `STORAGE_DRIVER` must be `local` — any other value throws at import. No S3 driver, no orphan-file sweep.

### 4.9 Internationalisation

Server: i18next with the fs backend, locales loaded synchronously at boot from `server/src/config/locales/{en,ar}`,
language from the `Accept-Language` header or `?lng=`, fallback `en`. Client: react-i18next with the HTTP backend
reading `client/public/locales/{en,ar}/translation.json`; the interface language is chosen per browser (before
sign-in). Parity of keys is enforced by tests in both workspaces.

### 4.10 Environment variables

**Server (`server/src/config/env.ts`, validated at import — a wrong value stops the server):**

| Variable | Default | Notes / SaaS relevance |
|---|---|---|
| `NODE_ENV` | `development` | `production` switches logs to JSON. |
| `PORT` | `5000` | |
| `DATABASE_URL` | **required** | One database for all tenants. |
| `JWT_SECRET` | **required** | One signing secret for all tenants. |
| `JWT_EXPIRES_IN` / `JWT_REFRESH_EXPIRES_IN` | `15m` / `7d` | |
| `LOGIN_MAX_FAILURES` / `LOGIN_LOCK_MINUTES` | `5` / `15` | |
| `PASSWORD_RESET_TTL_MINUTES` | `60` | |
| `CLIENT_URL` | `http://localhost:5173` | Base of reset links — **one origin for everyone** (no tenant subdomains). |
| `SMTP_HOST`, `SMTP_PORT` (587), `SMTP_USER`, `SMTP_PASSWORD` | — | One mail server for all tenants. |
| `EMAIL_FROM` | `no-reply@clinic.local` | **One sender for all tenants.** |
| `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD` / `REDIS_DB` | `localhost` / `6379` / — / `0` | |
| `LOG_LEVEL` | `info` | |
| `AUDIT_QUEUE_CONCURRENCY` | `5` | |
| `UPLOAD_DIR` / `MAX_FILE_SIZE` / `STORAGE_DRIVER` | `./uploads` / `20971520` / `local` | Local disk only. |
| `DEV_QUICK_LOGIN` | `false` | Password-less sign-in, honoured only with `NODE_ENV=development`. |
| `WHATSAPP_PROVIDER` | `none` (`none`/`log`/`meta`) | `meta` requires the four below. **Global — one WhatsApp number for every tenant.** |
| `WHATSAPP_API_URL` | `https://graph.facebook.com/v21.0` | |
| `WHATSAPP_API_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` | — | Global. |
| `SMS_PROVIDER` | `none` (`none`/`log`/`http`) | `http` requires `SMS_API_URL`, `SMS_API_KEY`. |
| `SMS_API_URL`, `SMS_API_KEY`, `SMS_SENDER` | — | **Global sender ID.** |
| `EMAIL_PROVIDER` | `none` (`none`/`log`/`smtp`) | `smtp` requires `SMTP_HOST`. |

**Seed only** (`scripts/seed.ts`): `SEED_ADMIN_EMAIL` (default `admin@clinic.com`), `SEED_ADMIN_PASSWORD` (default
`password123`). **Client** (build time): `VITE_API_URL` (e.g. `http://localhost:5000/api/v1`).

**In App. B / `.env.example` but not read by `env.ts`**: `API_VERSION`, `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`,
`DB_PASSWORD` (the example composes `DATABASE_URL` from them for reference only).

### 4.11 Deployment status today

| Item | State |
|---|---|
| Environments | **Local development only.** `docker compose up -d` (Postgres + Redis), `npm run dev` in each workspace. |
| Build | `server`: `tsc` + locale copy → `dist/server.js`, `npm run prisma:deploy` applies migrations; `client`: `tsc -b && vite build` → static files. A runtime-only install (`npm ci --omit=dev`) was verified to boot (status report). |
| Containers / CI | **None**: no Dockerfile, no CI workflow in the repository. |
| Hosting | Not chosen. Research in `hosting_guide.md` and `complete-saas-deployment-hosting-guide.md` (2026-09-28): Cloudflare Pages / Vercel for the SPA + Railway / Render or a VPS for API, Postgres, Redis; object storage needed because PaaS disks are ephemeral. |
| `phases.md` | Phase 6 "Deployment configuration", "Security audit", "Data seeding for demo", "Real clinic pilot test" unticked. |
| Production hardening gaps | `cors()` allows every origin; no security-headers middleware; `/health` returns `ok` without checking DB / Redis / queues; logs go to stdout only (no error tracking or metrics); no IP rate limiting on public auth routes (only per-account lockout); **the Cairo font files are not tracked in git** (see Appendix B). |

---

## 5. Data model

**51 Prisma models, 76 enums, 28 migrations** (`0_init` + 27 named migrations up to
`20261008110000_message_send_params`). Tables are `snake_case` plural (`@@map`), primary keys UUID, timestamps on
every table, soft delete by status or `deleted_at` (medical records never hard-deleted), enums typed in Postgres.

### 5.1 Entities by domain, with their tenancy key

Tenancy key: **org** = own `organization_id` column · **branch** = own `branch_id` (organisation through
`branches.organization_id`) · **parent** = reached through a parent row · **global** = shared by all tenants.

| Domain | Table | Tenancy key | Notes |
|---|---|---|---|
| Tenancy & identity | `organizations` | (root) | `status` (`active`/`suspended`), `subscription_plan` (free text), currency, timezone, locale, VAT and fee settings, message window, prefix, logo |
| | `branches` | org | unique `(organization_id, code)`; `country` drives phone dialling and citizen VAT; `is_main` |
| | `users` | org + branch | **`email` unique across all tenants**; one primary branch; provider fields; `preferences` JSON |
| | `roles` | org | unique `(organization_id, slug)`; `is_system` |
| | `permissions` | **global** | catalogue of 57 resource × action pairs, synced from code |
| | `role_permissions`, `user_roles` | parent | grant scope per pair |
| | `sequence_counters` | org | per-organisation counters (`patients`, `encounters`, plans, `invoice:YYYY`, `payment`, …) |
| | `audit_logs` | org (+ branch optional) | immutable (DB trigger); `user_id` **required** FK to `users` |
| Branch setup | `rooms`, `working_hours`, `holidays` | branch | holidays unique per branch and date |
| Patients | `patients` | branch | **no `organization_id` column**; `patient_number` **unique across all tenants** |
| | `patient_coverages` | parent (patient) | at most one current per patient |
| | `insurance_companies` | org | unique name per organisation |
| | `marketing_consents` | parent (patient) | channel opt-ins + marketing |
| Scheduling | `appointments` | branch | `appointment_number` **unique across all tenants**, from one global Postgres sequence |
| | `provider_schedules` | branch | |
| | `waitlist_entries` | branch | |
| Clinical core | `encounters` | branch | `encounter_number` **unique across all tenants** (per-organisation counter); visit category, no-charge reason |
| | `diagnoses` (findings), `procedures` | parent (encounter) | price snapshots |
| | `clinical_catalog_items` | org | unique `(organization_id, code_system, code)` and `(organization_id, seed_key)` |
| | `visit_intakes` | branch | unique per appointment and per encounter |
| | `finding_suggestion_dismissals` | parent | |
| | `documents` | branch | file key, size, mime, category, teeth, private, archived |
| Dental | `dental_charts`, `tooth_records`, `tooth_conditions`, `tooth_procedures` | parent (patient) | one chart per patient |
| Treatment plans | `treatment_plans` | branch | `plan_number` **unique across all tenants** (per-organisation counter) |
| | `treatment_phases`, `planned_procedures` | parent | |
| Periodontal | `perio_exams`, `perio_assessments`, `microbiology_samples` | branch | |
| | `perio_tooth_readings`, `perio_sites` | parent | |
| Exchange | `clinical_imports` | branch | |
| Billing | `services` | branch + org | `organization_id` denormalised (022) for the per-organisation code index |
| | `service_categories` | org | |
| | `invoices` | org + branch | unique `(organization_id, invoice_number)` |
| | `invoice_items` | parent | shares and tax per line |
| | `payments`, `credit_notes` | org | unique number per organisation |
| | `insurer_payments` | org + branch | |
| | `insurer_payment_allocations` | parent | |
| Communication | `message_templates`, `message_automations` | org | |
| | `messages` | branch | `dedup_key` unique, `provider_message_id` |
| | `notifications` | org + user | |

### 5.2 ER overview (simplified)

```mermaid
erDiagram
    organizations ||--o{ branches : "has"
    organizations ||--o{ users : "employs"
    organizations ||--o{ roles : "defines"
    users }o--o{ roles : "user_roles"
    roles }o--o{ permissions : "role_permissions"
    organizations ||--o{ clinical_catalog_items : "catalogue"
    organizations ||--o{ insurance_companies : "payers"
    organizations ||--o{ message_templates : "templates"
    organizations ||--o{ audit_logs : "audit"
    branches ||--o{ rooms : "rooms"
    branches ||--o{ working_hours : "hours"
    branches ||--o{ services : "price list"
    branches ||--o{ patients : "registers"
    patients ||--o{ appointments : "books"
    patients ||--o{ encounters : "visits"
    appointments |o--o| encounters : "visit link"
    encounters ||--o{ diagnoses : "findings"
    encounters ||--o{ procedures : "performs"
    patients ||--o| dental_charts : "chart"
    dental_charts ||--o{ tooth_records : "teeth"
    tooth_records ||--o{ tooth_conditions : "conditions"
    tooth_records ||--o{ tooth_procedures : "work"
    patients ||--o{ treatment_plans : "plans"
    treatment_plans ||--o{ treatment_phases : "phases"
    treatment_phases ||--o{ planned_procedures : "items"
    patients ||--o{ perio_exams : "perio"
    perio_exams ||--o{ perio_tooth_readings : "teeth"
    perio_tooth_readings ||--o{ perio_sites : "sites"
    patients ||--o{ invoices : "billed"
    invoices ||--o{ invoice_items : "lines"
    invoices ||--o{ payments : "paid by"
    invoices ||--o{ credit_notes : "credited"
    patients ||--o{ documents : "files"
    patients ||--o{ messages : "messages"
```

---

## 6. Multi-tenancy today and the gaps for SaaS

### 6.1 Organisation vs branch

| Concept | Meaning today | Carries |
|---|---|---|
| **Organisation** (`organizations`) | The **tenant**: one clinic business / legal entity. Every user, role, catalogue, template, invoice number series and audit entry belongs to exactly one. | Names EN/AR, contacts, tax ID, licence, currency, time zone, locale, VAT and fee settings, payment terms, follow-up window, message send window, patient number prefix, logo, voice dictation switch, `status`, `subscription_plan`. |
| **Branch** (`branches`) | A **physical site** of the organisation. Exactly one is the main branch. | Code (unique per organisation), address, `country` (phone dialling code and citizen VAT), rooms, weekly hours, holidays, its own price list (`services.branch_id`). |
| **User** | Belongs to one organisation and one **primary branch** (`users.branch_id`); the JWT carries both. | Roles of that organisation only. |
| **Patient** | Registered at a branch; visible across the organisation where a feature reads by organisation (documents, duplicates, profile by id). Lists and quick search default to the user's branch. | — |

### 6.2 How isolation works now

- **Shared database, shared schema, application-level isolation.** There is no Postgres row-level security
  (no `CREATE POLICY` in any migration) and no tenant-context middleware.
- The JWT gives `organization_id` and `branch_id`; controllers pass an *actor* to services; repositories filter by
  `organization_id`, by `branch: { organization_id }` for branch-scoped rows, or through the parent row.
- Foreign ids are answered **404, never 403** (`findOwn` in `organization.service.ts`; the same pattern across
  modules). Many suites test it (e.g. `tests/modules/organization.test.ts` "hides other organisations", the cross-tenant
  cases in `tests/rbac`, billing, communication, documents, hub, intake, follow-ups).
- Background jobs are organisation-aware: the communication tick and the overdue sweep iterate every organisation in
  its own time zone; audit entries carry `organization_id`.
- Some repository helpers take the organisation as an **optional** parameter (e.g. `patient.repository.findById(id,
  organization_id?)`) — isolation depends on every caller passing it.

### 6.3 Provisioning today

| Entry point | What it does | Who can run it |
|---|---|---|
| `npm run seed` (`server/scripts/seed.ts`) | Upserts **"Main Clinic HQ"** + main branch **`RUH-01` "Riyadh Branch"** (`country` SA), syncs the permission catalogue, provisions the six system roles, seeds the clinical catalogue (289 entries) and the communication defaults (templates + 6 automations), creates the owner `admin@clinic.com` (`SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`, default `password123`) with the Owner role, and seeds 23 default dental services on the branch. Idempotent. | A developer with shell access. |
| `POST /api/v1/organizations` (`organization.service.createOrganization`) | Creates an organisation from allow-listed fields, then `provisionDefaultRoles`, `clinicalCatalogService.seedOrganization`, `communicationService.seedOrganization`. **No branch, no user, no services.** | Any user holding `organization:write` — i.e. **any clinic Owner**. The creator stays in their own organisation and cannot read the new one afterwards (`findOwn` 404s), so the new organisation is orphaned. |
| Boot (`server.ts` → `permission.service.provisionAllOrganizations`) | Syncs the catalogue, then for **every** organisation: system roles (insert-only), owner grants, clinical catalogue (insert-only), communication defaults (insert-only). | Automatic at every start. |

### 6.4 The seeded "super admin" and its real powers

`admin@clinic.com` is called the *seeded super admin* in the status report, but in code it is **only the Owner of one
organisation** ("Main Clinic HQ"):

- It holds every permission pair **inside that organisation** (`syncOwnerGrants`).
- It **cannot** list, read or manage any other organisation, user or patient outside it.
- It **can** create another organisation through `POST /organizations`, but cannot see it afterwards.
- It **can** change its own organisation's `status` and `subscription_plan` (both are in
  `ORGANIZATION_UPDATABLE_FIELDS`) — the tenant controls its own plan and suspension flag. The admin page
  (`AdminOrg.tsx`) does not show these fields, but the API accepts them.
- `status = suspended` is **not enforced** anywhere: sign-in, refresh and every route ignore it.

There is **no platform-level identity** — no table, role, token audience or route for an operator outside the clinics.

### 6.5 What already helps a SaaS

- `organization_id` on every root entity and organisation-prefixed file keys (spec §23 "Multi-tenancy / SaaS
  (organization_id scoping is already in place)").
- Per-organisation catalogues, templates, automations, numbering of invoices / payments / credit notes, VAT settings,
  time zone and currency — two clinics can already run with different rules.
- A single provisioning path (roles + catalogue + communication) reused at creation and at boot.
- Insert-only seeding, so a clinic's own edits are never overwritten.
- RBAC re-resolved per request — a natural place to intersect grants with plan entitlements (§7.7).
- Environment-suffixed queues and organisation-aware jobs.

### 6.6 Gaps for a true SaaS

| # | Gap | Today (evidence) | Needed | Priority |
|---|---|---|---|---|
| G1 | **Tenant isolation hardening** | `GET /patients?branch_id=`, `GET /patients/search?branch_id=` and `POST /patients/search` accept a branch id **without checking it belongs to the caller's organisation** (`patient.controller.ts` → `listPatients` / `searchPatients` / `advancedSearch`). `listWaitlist` expires entries of the requested branch before its organisation-scoped read. Optional organisation parameters in repositories. No RLS. | Validate every `branch_id` override against the actor's organisation (the `billing.service` pattern `repo.branchOf(branch_id, organization_id)`); make organisation parameters required; an architecture test for the pattern; consider Postgres RLS as defence in depth (**Decision D1**). | **P0** |
| G2 | **Numbering collisions across tenants** | `patients.patient_number`, `encounters.encounter_number`, `treatment_plans.plan_number` are globally unique but numbered per organisation → the second tenant's `P-00001` / `ENC-00001` / `TP-00001` collide (status report, 011 research R9). `appointments.appointment_number` comes from one global sequence (no collision, but tenants see each other's volume through gaps). | Add `organization_id` (denormalised, as 022 did for `services`) and make the numbers unique per organisation; appointments from `nextSequence(org, 'appointments')`. | **P0** |
| G3 | **Platform identity** | None (§6.4). | Separate `platform_admins` realm (§7.6). | P0 for 027 |
| G4 | **Tenant lifecycle** | `organizations.status` (`active` / `suspended`) exists but is unenforced and tenant-writable; `subscription_plan` is free text, tenant-writable. | Platform-controlled status machine (trial → active → past due → suspended → cancelled), enforced at sign-in, refresh, every request and in the jobs; remove both fields from the tenant's allow-list. | P0 |
| G5 | **Self-signup and onboarding** | No public sign-up; organisations come from the seed or the Owner-only endpoint; staff accounts are created with a password by an admin (no invitation). | Public sign-up with e-mail / phone verification, provisioning (organisation + main branch + owner + services), onboarding checklist, e-mail invitations (§8.8). | P1 (028) |
| G6 | **Plans, limits and entitlements** | None. | Plans with limits (users, providers, branches, patients, messages per month, storage) and features; enforcement middleware; plan-filtered permissions. | P1 |
| G7 | **Billing of clinics** | None. Clinic invoices to patients exist, but nothing bills the clinic. ZATCA e-invoicing out of scope everywhere. | Subscriptions, platform invoices with **ZATCA Phase 2** compliance for the operator's own invoices (**Uncertain** — confirm with a tax adviser), a KSA-capable payment gateway (Moyasar, Tap, HyperPay, PayTabs; Stripe does not onboard Saudi-registered merchants as far as known — **Uncertain**), dunning (**Decision D4, D5**). | P2 (029) |
| G8 | **Usage metering** | Data exists but is not aggregated: `messages` (channel, status), `documents.file_size` (+ images not sized), `users.last_login_at`, counts of patients / branches. | Daily `tenant_usage_daily` snapshot job (BullMQ, like the overdue sweep). | P1 |
| G9 | **Per-tenant messaging credentials** | WhatsApp, SMS and e-mail providers are **global environment variables** — every clinic would send from the operator's WhatsApp number and SMS sender ID with one `EMAIL_FROM`; the WhatsApp webhook verifies one app secret and matches messages by `provider_message_id` across all tenants. | `tenant_channel_settings` with encrypted credentials; `driverFor(channel, organizationId)`; webhook routed by `phone_number_id`; platform defaults as fallback (**Decision D6**). | P0 before selling WhatsApp |
| G10 | **Domains** | One `CLIENT_URL`; `cors()` open; the SPA has no tenant notion before sign-in (e-mail decides the tenant). | Decide app domain vs per-tenant subdomains vs custom domains (**Decision D9**); CORS allowlist; tenant-aware links in mails. | P2 |
| G11 | **Impersonation / support access** | None. `audit_logs.user_id` is a required FK to a clinic user, so an operator's action cannot be recorded truthfully. | Time-boxed, reason-required impersonation, read-only by default, banner in the app, recorded in both the tenant's audit log (`impersonator_id`) and the platform audit log (**Decision D8**). | P2 |
| G12 | **Tenant data export and deletion (PDPL)** | Clinical FHIR / CSV export per patient and anonymised cohorts exist; no whole-tenant export; deletion is soft by design (§21 Patient #4 "medical records retained for legal compliance"). | Full tenant export (JSON / CSV + files), scheduled deletion after a retention period, data-processing agreement; reconcile PDPL rights with medical-record retention (**Decision D10**, legal review). | P1 |
| G13 | **Backups and restore** | Not configured (local Docker volumes). | Managed Postgres with point-in-time recovery, encrypted daily dumps off-site, object-storage versioning; per-tenant restore is only practical through tenant export in a shared schema. | P0 before any real clinic |
| G14 | **Object storage** | Local disk only (`STORAGE_DRIVER=local`). | S3-compatible driver behind `FileStorage`; keys are already organisation-prefixed, so per-tenant usage and export are easy. | P0 before hosting on a PaaS |
| G15 | **Feature flags per plan** | None. | `feature_flags` + per-tenant overrides; plan entitlements (§7.7). | P1 |
| G16 | **Announcements** | None. | Platform announcements in the tenant bell through `registerAlertSource`. | P3 |
| G17 | **Platform health and monitoring** | `/health` answers `ok` only; stdout logs; no error tracking, metrics or queue dashboard. | Deep health (DB, Redis, workers, queue depths), structured logs shipped, error tracking, uptime checks, a queue view in the console. | P1 |
| G18 | **Public-endpoint protection** | Per-account lockout only; no IP rate limits; no bot protection. | IP rate limits on `/auth/*`, sign-up and verification (`shared/rate-limit.ts` already exists), CAPTCHA on sign-up. | P0 for 028 |
| G19 | **Identity across tenants** | `users.email` is unique across all tenants — one person cannot hold accounts in two clinics with the same e-mail. | Accept for v1 (**Decision D11**) or move to per-organisation uniqueness with a tenant chooser at sign-in. | P3 |
| G20 | **Multi-branch work** | Several branches can be configured, but staff work in their primary branch: no branch switcher, lists default to `user.branch_id`. | A branch switcher and per-user branch access (spec §6 rule 4 "future") before selling a "multi-branch" tier. | P1 for the multi-branch tier |
| G21 | **Data residency** | Not decided. | Hosting region for health data of Saudi patients (PDPL transfer rules; health-sector rules) — **Uncertain**, legal review (**Decision D3**). | P0 before launch |

---

## 7. Super-admin dashboard — proposed scope

Everything in this section is **Proposed**.

### 7.1 Goals and principles

- Give the operator one console to **see every tenant, its plan, usage, health and money**, and to act on a tenant
  (suspend, reactivate, extend a trial, change a plan, help a user) **without touching the database**.
- **Separate realm**: platform administrators are not clinic users; their tokens never work on clinic routes and clinic
  tokens never work on platform routes.
- **No patient data by default**: the console shows counts and metadata. Seeing clinical data needs an explicit,
  reasoned, time-boxed impersonation that the clinic can see in its own audit log.
- **Everything audited**, reads included, in an immutable platform audit log.
- Bilingual like the product (Arabic and English), on the same design system.

### 7.2 Platform roles

| Role | Can |
|---|---|
| `platform_owner` | Everything, including platform admins, plans, prices, global provider settings. |
| `platform_support` | Tenants (read), support tools (reset owner password, resend invite, unlock, revoke sessions), impersonation (read-only), announcements. |
| `platform_finance` | Subscriptions, platform invoices, payments, revenue; tenants (read). |
| `platform_viewer` | Read-only dashboards (overview, tenants, usage, health). |

### 7.3 Screens

| # | Screen | Content | Actions |
|---|---|---|---|
| 1 | **Overview** | Tenants by status, new sign-ups (7 / 30 days), trials ending this week, MRR and change, failed payments, messages sent today by channel, queue health, last errors | Drill into any tile |
| 2 | **Tenants list** | Name EN/AR, slug / domain, plan, status, trial end, branches, active users (30 days), patients, messages this month, storage, MRR, created, last activity | Search, filter by status / plan / country, export CSV |
| 3 | **Tenant detail** | Tabs: *Profile* (organisation fields, owner contacts, country, VAT number), *Subscription* (plan, period, invoices, payment method), *Usage* (charts vs limits), *Users* (counts by role, owners, last sign-in — no patient data), *Branches*, *Channels* (WhatsApp / SMS / e-mail status), *Features* (flags and overrides), *Audit* (platform actions on this tenant), *Notes* | Suspend / reactivate / cancel, extend trial, change plan, override a limit, toggle a feature, impersonate, export data, schedule deletion |
| 4 | **Plans** | Plans with prices (monthly / yearly, SAR), limits, features, visibility on the landing page | Create, edit, retire (never delete a plan in use) |
| 5 | **Subscriptions & invoices** | Subscriptions by status, renewals due, platform invoices (ZATCA status), payments, refunds | Mark paid (bank transfer), void, retry charge, send invoice |
| 6 | **Usage & limits** | Usage per tenant and metric, tenants near or over limits | Override a limit with a reason and an expiry |
| 7 | **Revenue** | MRR, ARR, net new MRR, churn (logo and revenue), ARPA, trial conversion, by plan and month | Export |
| 8 | **Health & jobs** | API, DB, Redis status; BullMQ queues `audit`, `billing`, `messages`, `communication` (waiting, active, delayed, failed); worker heartbeats; webhook errors; failed messages per tenant | Retry failed jobs, pause a tenant's automations |
| 9 | **Support tools** | Search a user by e-mail across tenants | Reset owner password (sends the existing reset link), resend invite, unlock account (clear lockout keys), revoke sessions, start impersonation |
| 10 | **Feature flags** | Global flags and per-tenant overrides | Toggle, schedule |
| 11 | **Announcements** | Bilingual messages with severity, audience (all / plan / tenants), start and end | Create, end early |
| 12 | **Platform audit log** | Every platform action with actor, target, reason, IP, before / after | Filter, export |
| 13 | **Settings** | Platform default providers (WhatsApp BSP, SMS gateway, SMTP), payment gateway, e-invoicing provider, sign-up switches (trial length, card required), legal document versions, platform admins | Edit (platform owner only) |

### 7.4 Data model additions

| Table | Key columns | Notes |
|---|---|---|
| `platform_admins` | `id`, `email` (unique), `password_hash`, `name`, `role` (enum above), `mfa_secret` (encrypted), `mfa_enabled`, `status`, `last_login_at`, `created_at`, `updated_at` | Outside every organisation. |
| `plans` | `id`, `code` (unique), `name`, `name_ar`, `price_monthly`, `price_yearly`, `currency` (SAR), `limits` JSONB (`users`, `providers`, `branches`, `patients`, `messages_per_month`, `storage_gb`), `features` text[], `is_public`, `sort_order`, `status` | Drives the landing-page pricing. |
| `subscriptions` | `id`, `organization_id`, `plan_id`, `status` (`trialing`/`active`/`past_due`/`suspended`/`cancelled`/`expired`), `trial_ends_at`, `current_period_start`, `current_period_end`, `billing_cycle`, `cancel_at`, `provider`, `provider_customer_id`, `provider_token_ref`, `seats`, timestamps | One live subscription per organisation (partial unique). |
| `platform_invoices` | `id`, `organization_id`, `subscription_id`, `number`, `issue_date`, `due_date`, `subtotal`, `vat_amount`, `total`, `currency`, `status`, `zatca_uuid`, `zatca_status`, `qr_payload`, `pdf_key`, `provider_payment_id`, timestamps | The operator's own B2B invoices. |
| `platform_payments` | `id`, `platform_invoice_id`, `amount`, `method`, `provider_ref`, `status`, `received_at` | Card, mada, Apple Pay, bank transfer. |
| `tenant_usage_daily` | `organization_id`, `date`, `active_users`, `users`, `providers`, `branches`, `patients`, `messages_whatsapp`, `messages_sms`, `messages_email`, `storage_bytes`, `documents` | Unique `(organization_id, date)`; written by a daily job. |
| `feature_flags` | `key`, `description`, `default_enabled` | |
| `tenant_feature_overrides` | `organization_id`, `key`, `enabled`, `reason`, `set_by`, `expires_at` | |
| `tenant_limit_overrides` | `organization_id`, `limit`, `value`, `reason`, `set_by`, `expires_at` | |
| `announcements` | `id`, `title`, `title_ar`, `body`, `body_ar`, `severity`, `audience` JSONB, `starts_at`, `ends_at`, `dismissible`, `created_by` | |
| `announcement_dismissals` | `announcement_id`, `user_id`, `dismissed_at` | |
| `platform_audit_logs` | `id`, `platform_admin_id`, `action`, `target_type`, `target_id`, `organization_id`, `reason`, `changes` JSONB, `ip_address`, `user_agent`, `created_at` | Immutable (same trigger as `audit_logs`). |
| `impersonation_sessions` | `id`, `platform_admin_id`, `organization_id`, `target_user_id`, `mode` (`read_only`/`full`), `reason`, `started_at`, `expires_at`, `ended_at` | |
| `tenant_channel_settings` | `organization_id`, `channel`, `provider`, `credentials_encrypted`, `sender` (phone number id / sender ID / from address), `status`, `verified_at` | Replaces the global channel env vars per tenant; platform defaults remain as fallback. |
| `tenant_domains` | `organization_id`, `hostname`, `kind` (`subdomain`/`custom`), `verified_at`, `tls_status` | Only if **Decision D9** chooses tenant domains. |
| `organizations` (changes) | `slug` (unique), `status` extended or moved to `subscriptions`, `onboarding_completed_at`, `deleted_at`, `country` | `status` and `subscription_plan` leave the tenant's allow-list. |
| `audit_logs` (change) | `impersonator_id` (nullable FK → `platform_admins`) | So the clinic sees "done by support on behalf of …". |

### 7.5 API sketch (`/api/v1/platform/*`)

```
POST   /api/v1/platform/auth/login                         # e-mail + password → MFA challenge
POST   /api/v1/platform/auth/mfa/verify                    # TOTP → platform session (short-lived JWT, aud=platform)
POST   /api/v1/platform/auth/refresh | /auth/logout

GET    /api/v1/platform/overview                           # KPI tiles
GET    /api/v1/platform/tenants                            # ?q&status&plan&country&page
POST   /api/v1/platform/tenants                            # sales-led creation (same provisioning as sign-up)
GET    /api/v1/platform/tenants/:id
PATCH  /api/v1/platform/tenants/:id                        # profile, slug, notes
POST   /api/v1/platform/tenants/:id/suspend | /reactivate | /cancel | /extend-trial
GET    /api/v1/platform/tenants/:id/usage                  # ?from&to
GET    /api/v1/platform/tenants/:id/users                  # staff metadata only
POST   /api/v1/platform/tenants/:id/owner/reset-password
POST   /api/v1/platform/tenants/:id/users/:userId/unlock | /revoke-sessions | /resend-invite
POST   /api/v1/platform/tenants/:id/impersonate            # { user_id, mode, reason, minutes } → tenant token marked impersonated
POST   /api/v1/platform/impersonations/:id/end
GET    /api/v1/platform/tenants/:id/channels ; PUT .../channels/:channel
PUT    /api/v1/platform/tenants/:id/features/:key ; PUT .../limits/:limit
POST   /api/v1/platform/tenants/:id/export                 # whole-tenant export job
POST   /api/v1/platform/tenants/:id/deletion               # schedule deletion after the retention period

GET    /api/v1/platform/plans ; POST ; PUT /:id
GET    /api/v1/platform/subscriptions ; GET /:id ; POST /:id/change-plan
GET    /api/v1/platform/invoices ; POST /:id/mark-paid | /:id/void | /:id/retry
GET    /api/v1/platform/revenue                            # MRR, ARR, churn, ARPA by month
GET    /api/v1/platform/health                             # DB, Redis, workers, webhook errors
GET    /api/v1/platform/queues ; POST /:name/retry-failed
GET    /api/v1/platform/feature-flags ; PUT /:key
GET    /api/v1/platform/announcements ; POST ; PUT /:id
GET    /api/v1/platform/audit-logs
GET    /api/v1/platform/settings ; PUT
GET    /api/v1/platform/admins ; POST ; PUT /:id

# Tenant-side additions (clinic JWT)
GET    /api/v1/subscription                                # Owner: plan, limits vs usage, invoices, change plan
GET    /api/v1/announcements                               # active announcements for the caller (also merged into the bell)
POST   /api/v1/payments-gateway/webhook                    # signed payment-provider callbacks (public, signature-checked)
```

### 7.6 Security model

| Control | Proposal |
|---|---|
| Separate realm | `platform_admins` table; own `PLATFORM_JWT_SECRET` and `aud: platform`; the clinic `authenticate` refuses platform tokens and the platform guard refuses clinic tokens. |
| Separate origin | The console on its own subdomain (e.g. `admin.<domain>`) as its own build (a second Vite entry or a small `platform-client/` workspace — **Decision D2**); never linked from the clinic app. |
| MFA | TOTP mandatory for every platform admin; recovery codes; WebAuthn later. |
| Network | IP allowlist (`PLATFORM_ALLOWED_IPS`) or VPN / zero-trust access in front of the console. |
| Sessions | 10-minute access token, 8-hour refresh, re-authentication for destructive actions (suspend, delete, impersonate full). |
| Least privilege | The four platform roles; finance cannot impersonate; support cannot change prices. |
| Audit | Every platform request recorded in `platform_audit_logs` (reads included) with a required reason for tenant-affecting actions. |
| Impersonation | Reason required, read-only by default, at most 30–60 minutes, a banner in the clinic app, every action recorded in the tenant's `audit_logs` with `impersonator_id`, the clinic's Owner can see (and optionally must approve — **Decision D8**) the sessions. |
| Secrets | Tenant channel and payment credentials encrypted at rest (`ENCRYPTION_KEY` from a secret manager), never returned in full by the API. |
| Data minimisation | Platform screens show counts and metadata, not patient records. |

### 7.7 Mapping onto existing code seams

| Need | Existing seam | Change |
|---|---|---|
| Tenant provisioning | `organization.service.createOrganization` (roles + catalogue + communication), `scripts/seed.ts` (branch + owner + services), `service.service.seedBranchServices` | Extract one `provisionTenant({ organization, branch, owner })` used by sign-up, the platform console and the seed. |
| Tenant status | `organizations.status`, `auth.service.completeLogin` / `refreshSession`, `role.middleware.requirePermission` | Check the organisation's status (cached in Redis ~60 s) at sign-in, refresh and per request; read-only mode allows `GET` only; jobs skip non-active tenants. |
| Plan entitlements | `permission.service.effectivePermissions` + client `usePermissions` / `navigation.ts` | Intersect role grants with the plan's features → menus, tabs and buttons disappear automatically for features outside the plan; a `requireFeature(key)` guard for sub-features that have no permission pair (e.g. automations). |
| Limits | Write routes (`POST /users`, `POST /branches`, `POST /patients`, `POST /messages/send`, uploads) | `enforceLimit(kind)` middleware reading plan limits + overrides; the communication tick stops creating automatic messages over the monthly quota (as *skipped* with a reason). |
| Usage metering | BullMQ repeatable jobs (`billing.queue.ts` pattern); `messages`, `documents.file_size`, `users.last_login_at` | A daily `platform:usage` job writing `tenant_usage_daily`. |
| Per-tenant channels | `shared/channels/index.ts` `driverFor(channel)`, `channelModes()`, `webhook.service.ts` | `driverFor(channel, organizationId)` reading `tenant_channel_settings`; webhook finds the tenant by `phone_number_id`; the *Communication* admin page shows per-tenant availability. |
| Announcements | `user/user.alerts.ts` `registerAlertSource` (the bell) | Register an announcements source. |
| Support: reset owner password | `auth.service.forgotPassword` (single-use Redis token + mail) | Call it from the console for the tenant's owner. |
| Support: unlock / revoke | `auth.repository` lockout keys, `revokeAllRefreshTokens` | Expose to the console. |
| Impersonation audit | `audit.middleware` + `audit_logs` | Add `impersonator_id`; impersonated tokens carry it. |
| Files per tenant | `shared/storage.ts` keys prefixed by organisation | S3 driver; storage usage by prefix; whole-tenant export by prefix. |
| Health | `/health`, queue modules | Deep health and queue counts endpoints for the console. |

### 7.8 Phased delivery

| Phase | Scope | Exit criteria |
|---|---|---|
| **P0 — Tenancy foundation** (prerequisites, §9.3) | G1, G2, G4 (enforcement), G9 (per-tenant channels), G13, G14, G18; remove `status` / `subscription_plan` from the tenant allow-list; move `POST /organizations` to the platform. | Two tenants run side by side in one database with no collision and no cross-tenant read; a suspended tenant cannot sign in. |
| **P1 — Read-only console** | Platform realm with MFA, overview, tenants list / detail, usage (daily job), health and queues, platform audit log. | The operator sees every tenant without SQL. |
| **P2 — Lifecycle and plans** | Status actions, plans, limits and entitlements enforcement, feature flags, trial handling. | A plan change takes effect within a minute; limits refuse with a translated message. |
| **P3 — Subscription billing** (029) | Subscriptions, payment gateway, platform invoices with ZATCA, dunning, revenue metrics. | A trial converts to paid by card; a failed renewal ends in read-only after the grace period. |
| **P4 — Support and comms** | Impersonation, support tools, announcements. | Every support action shows up in both audit logs. |
| **P5 — Data lifecycle and domains** | Whole-tenant export, scheduled deletion, tenant subdomains / custom domains. | A cancelled tenant receives its export and is deleted after the retention period. |

---

## 8. Landing page — content plan

Everything in this section is **Proposed**. The product name is a placeholder: the app calls itself "Clinic System" /
«نظام العيادة» (`app_name` in the locales) — **Decision D12** picks a brand.

### 8.1 Goal, audience, calls to action

- **Audience**: owners and managers of private dental clinics in Saudi Arabia (then the GCC), the dentists who choose
  the software, and front-desk leads.
- **Primary CTA**: *Start your free trial* («ابدأ التجربة المجانية») → sign-up (§8.8).
- **Secondary CTA**: *Book a demo* («احجز عرضًا توضيحيًا») → a short form (name, clinic, city, phone, preferred time)
  or a WhatsApp click-to-chat link.
- **Arabic first**: `/` serves Arabic (`lang="ar" dir="rtl"`), `/en/` English, with a language switch and
  `hreflang` links.

### 8.2 Page sections and screenshots

| # | Section | Content | Screenshot from the real app (route) |
|---|---|---|---|
| 1 | Header | Logo, Features, Pricing, FAQ, language switch, *Sign in* (→ app), *Start free trial* | — |
| 2 | Hero | Headline, sub-headline, two CTAs, trust line | Clinic dashboard with the Today board (`/dashboard`, receptionist) |
| 3 | Problem → solution | Three pains, one answer | — |
| 4 | Value props (4) | Arabic first · Front desk · Clinical depth · Money that adds up | Icons only |
| 5 | Feature: Today board & scheduling | Board, calendar by doctor / chair, drag to reschedule, next available, waitlist | `/today`; `/appointments` (day view by provider) |
| 6 | Feature: Patient hub | Pinned alerts, tabs, coverage, balance | `/patients/:id` (Overview tab) |
| 7 | Feature: Guided visit & intake | Steps, intake at the desk, summary | `/encounters/:id` (step bar + intake card) |
| 8 | Feature: Dental chart | Basic and Advanced styles, conditions, work, planned layer | Hub *Chart* tab in Advanced style |
| 9 | Feature: Periodontal charting | Keyboard grid, graph, staging, compare | `/patients/:id/perio/:examId`, `/patients/:id/perio/compare` |
| 10 | Feature: Treatment plans | Phases, acceptance, progress, plan invoices | `/treatment-plans/:id` |
| 11 | Feature: WhatsApp reminders | Automations, templates in both languages, delivery receipts | `/admin/communication`; the send dialog from the hub |
| 12 | Feature: Insurance & VAT | Coverage split, VAT, receivables, cash summary, PDFs | `/billing/invoices/:id`, `/billing/receivables`, a bilingual invoice PDF |
| 13 | Feature: Security & audit | Roles, scopes, audit log, sessions | `/admin/roles`, `/admin/audit-logs` |
| 14 | Feature: Documents & data exchange | X-rays on teeth, FHIR / CSV / QR export | Hub *Documents* tab; the export menu |
| 15 | Pricing | Plan cards from `plans` (§8.4) | — |
| 16 | Testimonials | Placeholder cards until the pilot clinic agrees to be quoted | — |
| 17 | FAQ | 8–10 questions (§8.3.6) | — |
| 18 | Final CTA | Trial + demo | — |
| 19 | Footer | Product, company, legal pages, contact, WhatsApp, CR / VAT numbers of the operator | — |

Screenshots: take them **after** the owner's walks (M21–M29) from a demo tenant with fictional patients (026 "data
seeding for demo"), in both languages, at 1440 px and a phone width.

### 8.3 Draft copy (English and Arabic)

#### 8.3.1 Hero

| | English | العربية |
|---|---|---|
| Headline | The dental clinic system that speaks Arabic first. | نظام إدارة عيادات الأسنان الذي يتحدث العربية أولًا. |
| Sub-headline | Bookings and WhatsApp reminders, a real dental and periodontal chart, treatment plans, and insurance-aware invoices with VAT — your whole clinic day in one secure system built for Saudi Arabia and the Gulf. | الحجوزات وتذكيرات واتساب، ومخطط أسنان ولثة احترافي، وخطط العلاج، وفواتير تراعي التأمين وضريبة القيمة المضافة — يوم عيادتك كاملًا في نظام واحد آمن، مصمَّم للمملكة العربية السعودية ودول الخليج. |
| Primary CTA | Start your free trial | ابدأ التجربة المجانية |
| Secondary CTA | Book a demo | احجز عرضًا توضيحيًا |
| Trust line (depends on D5) | No credit card · Arabic support · Your data stays yours | بدون بطاقة ائتمانية · دعم باللغة العربية · بياناتك ملكك |

#### 8.3.2 Problem → solution

| English | العربية |
|---|---|
| **The problem.** Most clinics juggle a booking app, paper charts, a spreadsheet for insurance and a phone full of WhatsApp chats. Every hand-off costs time — and sometimes a patient. | **المشكلة.** تتنقّل معظم العيادات بين تطبيق للحجز، وملفات ورقية، وجدول بيانات للتأمين، وهاتف مليء بمحادثات واتساب. وكل انتقال يكلّف وقتًا — وأحيانًا مريضًا. |
| **The answer.** One system follows the patient from the first call to the last payment, and every step is a click or two away. | **الحل.** نظام واحد يرافق المريض من أول اتصال حتى آخر دفعة، وكل خطوة على بُعد نقرة أو نقرتين. |

#### 8.3.3 Value propositions

| English | العربية |
|---|---|
| **Arabic first, truly bilingual.** Every screen, message and printed invoice in Arabic and English; names stored in both scripts; layouts that mirror correctly. | **العربية أولًا، وثنائي اللغة فعلًا.** كل شاشة ورسالة وفاتورة مطبوعة بالعربية والإنجليزية، والأسماء محفوظة باللغتين، وواجهة تنعكس من اليمين إلى اليسار بشكل صحيح. |
| **Built around the front desk.** Check in, record vital signs, take a payment — in as few clicks as possible. A payment takes four clicks from the Today board. | **مصمَّم لموظف الاستقبال.** تسجيل الوصول، وأخذ العلامات الحيوية، وتحصيل الدفعة بأقل عدد من النقرات — الدفع بأربع نقرات فقط من لوحة اليوم. |
| **Clinical depth dentists respect.** An anatomical tooth chart with roots, ICDAS caries detail, implants and prosthetics, and full periodontal charting with 2018 staging and grading. | **عمق سريري يقدّره أطباء الأسنان.** مخطط أسنان تشريحي بالجذور، وتفاصيل التسوس وفق ICDAS، والزرعات والتركيبات، ومخطط لثة كامل مع تصنيف 2018 للمراحل والدرجات. |
| **Money that adds up.** 15 % VAT with the citizen exemption, patient and insurer shares, receivables per insurance company, credit notes and a daily cash summary. | **حسابات مضبوطة.** ضريبة القيمة المضافة 15% مع إعفاء المواطنين، وتقسيم حصة المريض وشركة التأمين، ومستحقات كل شركة تأمين، وإشعارات دائنة، وملخص نقدي يومي. |

#### 8.3.4 Feature blocks

| Block | English | العربية |
|---|---|---|
| Today board | **Your whole day on one board.** Who has not arrived, who is waiting, who is in the chair and who is done — refreshed every minute, with the patient's alerts and balance one click away. | **يومك كله في لوحة واحدة.** من لم يصل بعد، ومن ينتظر، ومن على الكرسي، ومن انتهى — تتحدّث كل دقيقة، مع تنبيهات المريض ورصيده على بُعد نقرة. |
| Scheduling | **A calendar that prevents mistakes.** Bookings respect working hours, breaks, holidays and each doctor's schedule. See the day by doctor or by chair, drag to reschedule, and fill gaps from the waitlist. | **تقويم يمنع الأخطاء.** تحترم الحجوزات ساعات العمل والاستراحات والإجازات وجدول كل طبيب. اعرض اليوم حسب الطبيب أو الكرسي، واسحب الموعد لتغييره، واملأ الفراغات من قائمة الانتظار. |
| Patient hub | **Everything about the patient, one click away.** Alerts, appointments, visits, chart, plans, documents, balance and messages in one file — in Arabic and English. | **كل ما يخص المريض على بُعد نقرة.** التنبيهات والمواعيد والزيارات والمخطط والخطط والمستندات والرصيد والرسائل في ملف واحد — بالعربية والإنجليزية. |
| Guided visit & intake | **A visit that guides, never blocks.** Vital signs recorded at the desk appear in the doctor's visit. Complaint, findings, chart, procedures and plan as clear steps, with a summary before you finish. | **زيارة ترشدك ولا تعيقك.** العلامات الحيوية المسجّلة في الاستقبال تظهر في زيارة الطبيب مباشرة. الشكوى والنتائج والمخطط والإجراءات والخطة في خطوات واضحة، مع ملخص قبل الإنهاء. |
| Dental chart | **Teeth that look like teeth.** Choose the classic arch or an anatomical view with roots. Record caries by surface, fillings, crowns, bridges, implants and dentures — and see the treatment plan on the same chart. | **أسنان تبدو كالأسنان.** اختر القوس التقليدي أو العرض التشريحي بالجذور. سجّل التسوس حسب السطح، والحشوات والتيجان والجسور والزرعات وأطقم الأسنان — وشاهد خطة العلاج على المخطط نفسه. |
| Periodontal charting | **Chart a full mouth with the keyboard.** Six sites per tooth, bleeding and suppuration, mobility and furcation, a live graph, and staging, grading and recall suggested from the measurements. | **مخطط لثة كامل بلوحة المفاتيح.** ست نقاط لكل سن، والنزف والصديد، والحركة وإصابة مفترق الجذور، ورسم بياني فوري، مع اقتراح المرحلة والدرجة وموعد المتابعة من القياسات. |
| Treatment plans | **Plans patients understand.** Phases, prices locked at acceptance, signed consent on file, progress that updates itself as work is done, and invoices per phase. | **خطط علاج يفهمها المريض.** مراحل واضحة، وأسعار تُثبَّت عند الموافقة، وإقرار موقَّع محفوظ، وتقدّم يتحدّث تلقائيًا مع كل إجراء، وفوترة حسب المرحلة. |
| WhatsApp reminders | **Fewer no-shows, without lifting a finger.** Automatic confirmations and reminders 24 hours and 2 hours before the visit, payment and follow-up messages — sent only within your hours and only on the channels each patient accepts. | **مواعيد فائتة أقل دون أي جهد.** تأكيد تلقائي للحجز وتذكير قبل الموعد بيوم وبساعتين، ورسائل للدفع والمتابعة — تُرسل فقط ضمن الساعات التي تحددها، وعبر القنوات التي يوافق عليها كل مريض. |
| Insurance & VAT | **Insurance co-pay worked out for you.** Each invoice splits the patient's share and the insurer's share, applies VAT and the citizen exemption, and tracks what every insurance company owes. | **حصة التأمين محسوبة تلقائيًا.** كل فاتورة تقسّم حصة المريض وحصة شركة التأمين، وتطبّق ضريبة القيمة المضافة وإعفاء المواطنين، وتتابع المستحق على كل شركة تأمين. |
| Security & audit | **Who did what, and when — for every record.** Six ready roles plus your own, permissions down to each action, secure sessions, and an audit log that cannot be edited. | **من فعل ماذا ومتى — لكل سجل.** ستة أدوار جاهزة إضافة إلى أدوارك الخاصة، وصلاحيات حتى مستوى كل إجراء، وجلسات آمنة، وسجل تدقيق لا يمكن تعديله. |
| Documents & data | **Your images and your data, in their place.** X-rays tagged to teeth, private documents protected, and clinical data exported in open formats (FHIR, CSV, Excel). | **صورك وبياناتك في مكانها.** صور الأشعة مرتبطة بالأسنان، والمستندات الخاصة محمية، والبيانات السريرية قابلة للتصدير بصيغ مفتوحة (FHIR وCSV وExcel). |

#### 8.3.5 Pricing (proposal — illustrative)

Prices are **placeholders to validate with market research (Decision D4)**; limits map to §7.4 `plans.limits`.
Yearly billing = two months free.

| | Starter | Clinic | Multi-branch | Enterprise |
|---|---|---|---|---|
| AR name | الأساسية | العيادة | متعددة الفروع | المؤسسات |
| Illustrative price / month | SAR 249 | SAR 549 | SAR 1,199 | Custom |
| Branches | 1 | 1 | up to 5 (needs G20) | Custom |
| Staff users | 3 | 10 | 30 | Custom |
| Patients | Unlimited | Unlimited | Unlimited | Unlimited |
| WhatsApp / SMS messages included per month | 300 | 1,500 | 5,000 | Custom |
| Document storage | 5 GB | 25 GB | 100 GB | Custom |
| Core: patients, appointments, Today board, visits, dental chart (both styles), treatment plans, documents, invoices & payments, audit log | Yes | Yes | Yes | Yes |
| Automatic reminders and templates | Confirmation + 24 h | All six | All six | All six |
| Periodontal charting, staging and recall | — | Yes | Yes | Yes |
| Insurance coverage, receivables, credit notes | — | Yes | Yes | Yes |
| Clinical data exchange (FHIR / CSV / QR) | — | Yes | Yes | Yes |
| Research analytics, cohort export | — | — | Yes | Yes |
| Own WhatsApp number (needs G9) | — | Yes | Yes | Yes |
| Custom domain, dedicated onboarding, data residency options | — | — | — | Yes |

Arabic plan blurbs: الأساسية — «لعيادة ناشئة تريد البدء اليوم» · العيادة — «لعيادة مكتملة الفريق تريد كل الأدوات» ·
متعددة الفروع — «لمجموعة عيادات تدار من مكان واحد» · المؤسسات — «لاحتياجات خاصة واتفاقيات مخصّصة».

#### 8.3.6 FAQ

| # | English | العربية |
|---|---|---|
| 1 | **Is the system available in Arabic?** Yes — Arabic is the default, with full English. Every screen, message and printout works in both. | **هل النظام متوفر بالعربية؟** نعم — العربية هي اللغة الافتراضية مع دعم كامل للإنجليزية، وكل الشاشات والرسائل والمطبوعات تعمل باللغتين. |
| 2 | **Where is my data stored?** *[Depends on D3 — state the hosting country and provider once chosen.]* | **أين تُحفظ بياناتي؟** *[يعتمد على القرار D3 — يُذكر بلد الاستضافة ومزوّدها بعد اختيارهما.]* |
| 3 | **Who can see patient records?** Only the roles you allow. Every view of a sensitive record and every change is written to an audit log that cannot be edited. | **من يمكنه رؤية سجلات المرضى؟** الأدوار التي تسمح لها فقط. وكل اطلاع على سجل حساس وكل تعديل يُسجَّل في سجل تدقيق غير قابل للتعديل. |
| 4 | **Can reminders go out from our own WhatsApp number?** *[Yes once G9 ships; until then from the platform's number — D6.]* | **هل تُرسل التذكيرات من رقم واتساب الخاص بعيادتنا؟** *[نعم بعد تنفيذ G9؛ وحتى ذلك الحين من رقم المنصة — القرار D6.]* |
| 5 | **Does it handle insurance?** It records each patient's coverage, splits every invoice between the patient and the insurer, and tracks receivables per company. Electronic claims submission is not included yet. | **هل يدعم التأمين الطبي؟** يسجّل تغطية كل مريض، ويقسّم كل فاتورة بين المريض وشركة التأمين، ويتابع المستحقات لكل شركة. إرسال المطالبات إلكترونيًا غير مشمول حاليًا. |
| 6 | **Does it calculate VAT?** Yes — 15 % by default, configurable, with the citizen exemption and VAT-exempt services. | **هل يحسب ضريبة القيمة المضافة؟** نعم — 15% افتراضيًا وقابلة للتعديل، مع إعفاء المواطنين والخدمات المعفاة. |
| 7 | **Can I export my data?** Clinical data exports to FHIR, CSV and Excel today; a full clinic export is part of the subscription terms *[G12]*. | **هل يمكنني تصدير بياناتي؟** تُصدَّر البيانات السريرية بصيغ FHIR وCSV وExcel حاليًا، وتصدير بيانات العيادة كاملة جزء من شروط الاشتراك *[G12]*. |
| 8 | **How long is the free trial?** *[D5 — e.g. 14 days, full features.]* | **كم مدة التجربة المجانية؟** *[القرار D5 — مثلًا 14 يومًا بكامل المزايا.]* |
| 9 | **Do I need to install anything?** No — it runs in the browser on any computer or tablet. | **هل أحتاج إلى تثبيت أي برنامج؟** لا — يعمل من المتصفح على أي حاسوب أو جهاز لوحي. |
| 10 | **Can I bring my existing patient list?** *[Proposed CSV import in onboarding — do not promise before it exists.]* | **هل يمكنني نقل قائمة مرضاي الحالية؟** *[استيراد CSV مقترح ضمن الإعداد — لا يُوعد به قبل توفّره.]* |

#### 8.3.7 Final CTA and footer

| English | العربية |
|---|---|
| **Ready to run your clinic in one place?** Start your free trial today, or book a 20-minute demo with our team. | **جاهز لإدارة عيادتك من مكان واحد؟** ابدأ تجربتك المجانية اليوم، أو احجز عرضًا توضيحيًا لمدة 20 دقيقة مع فريقنا. |
| Footer links: Features · Pricing · FAQ · Security · Privacy policy · Terms of service · Data processing agreement · Contact | روابط التذييل: المزايا · الأسعار · الأسئلة الشائعة · الأمان · سياسة الخصوصية · شروط الاستخدام · اتفاقية معالجة البيانات · تواصل معنا |

### 8.4 Claims to avoid (accuracy guardrail)

Do **not** claim, until the capability exists: ZATCA / Fatoora compliance or e-invoice QR; NPHIES or electronic
insurance claims; HIPAA; AI diagnosis; patient or doctor mobile apps; offline use; Hijri calendar; online card payments
by patients; lab, pharmacy or radiology integrations; "multi-branch" beyond what G20 delivers; a specific hosting
country (D3); "setup in minutes" before the onboarding wizard ships. The citizen VAT rule should be worded by a tax
adviser (private healthcare for Saudi citizens is generally zero-rated with the VAT borne by the state — **Uncertain**,
verify the current rule).

### 8.5 SEO

| | English | العربية |
|---|---|---|
| Title | Dental Clinic Management Software in Arabic & English · [Brand] | برنامج إدارة عيادات الأسنان بالعربية والإنجليزية · [العلامة] |
| Meta description | Appointments, WhatsApp reminders, dental and periodontal charts, treatment plans and invoicing with VAT and insurance — one secure system for clinics in Saudi Arabia. | المواعيد وتذكيرات واتساب ومخطط الأسنان واللثة وخطط العلاج والفوترة مع التأمين وضريبة القيمة المضافة — نظام واحد آمن لعيادات المملكة. |
| Keywords | dental clinic software Saudi Arabia; dental practice management software; clinic management system Arabic; dental EMR KSA; odontogram software; periodontal charting software; dental billing VAT Saudi; WhatsApp appointment reminders clinic; dental insurance billing Riyadh; cloud dental software GCC | برنامج إدارة عيادات الأسنان؛ نظام إدارة العيادات؛ برنامج عيادة أسنان؛ نظام مواعيد العيادات؛ تذكير المواعيد عبر واتساب؛ ملف المريض الإلكتروني؛ مخطط الأسنان؛ مخطط اللثة؛ فواتير العيادة وضريبة القيمة المضافة؛ برنامج عيادات الرياض؛ نظام عيادات سحابي |

Technical SEO: one URL per language with `hreflang="ar"` / `hreflang="en"` and `x-default` → Arabic; static HTML
(no client-only rendering); `schema.org/SoftwareApplication` with offers from the public plans; Open Graph images in
both languages; sitemap and robots; Core Web Vitals budget (LCP < 2.5 s on 4G).

### 8.6 Technology choice

| Option | Pros | Cons |
|---|---|---|
| **A. Separate static site** (`landing/` workspace — e.g. Astro or a multi-page Vite build — deployed to a CDN at the apex domain; the app stays at `app.<domain>`) | Pre-rendered HTML (SEO), tiny pages, independent deploys, marketing can change copy without touching the app, no app bundle on the homepage | A new workspace and dependency (justify in the plan's Complexity Tracking — constitution "Technology Constraints") |
| B. Public routes inside the existing SPA | No new tooling | Client-rendered (weak SEO), ships the app bundle to visitors, couples marketing to app releases, the app's `ProtectedRoute` / shell would need a public branch |

**Recommendation: A**, sharing the design language: import `client/src/styles/tokens.css` (Tailwind 4 `@theme`) or
extract it into a small shared package; the same self-hosted Cairo files (fix the git-ignore first — Appendix B);
logical utilities for RTL; Arabic at `/`. Keep analytics privacy-friendly and cookie-light (**Decision D13**).

### 8.7 Legal pages

Privacy policy (PDPL notice: controller / processor roles, purposes, retention, rights, cross-border transfers, breach
notification), terms of service, data processing agreement (the clinic is the controller of patient data, the
operator a processor), cookie notice, acceptable use, security overview, sub-processors list (hosting, e-mail, SMS,
WhatsApp, payment gateway), SLA for paid plans. **All need Saudi legal review** (PDPL and health-sector rules —
**Uncertain**).

### 8.8 Sign-up → onboarding flow

```mermaid
flowchart LR
    A[Landing page] -->|Start free trial| B[Sign-up form]
    B --> C[Verify e-mail / phone OTP]
    C --> D[provisionTenant: organisation + main branch + owner + roles + catalogue + templates + services]
    D --> E[App: onboarding checklist]
    E --> E1[Clinic profile, logo, VAT number]
    E --> E2[Hours and rooms]
    E --> E3[Invite staff]
    E --> E4[Prices and billing settings]
    E --> E5[Messaging channels]
    E --> E6[First patient and first booking]
```

| Step | Asks for | Reuses |
|---|---|---|
| 1. Sign-up | Clinic name (EN/AR), owner name, work e-mail, mobile (KSA format), password (spec §6 rule 7), country, city, terms acceptance; CAPTCHA | Validators, `shared/phone.ts`, bcrypt |
| 2. Verify | E-mail link and / or SMS OTP | Reset-token mechanism in Redis; SMS driver |
| 3. Provision | — | `createOrganization` + seed logic (branch, owner, roles, catalogue, templates, automations, 23 services) |
| 4. Clinic profile | Logo, tax ID (VAT number), licence, currency / time zone (defaults SAR / Asia/Riyadh) | *Settings* page (`/admin/org`) |
| 5. Hours & rooms | Weekly hours (*Copy to other days*), rooms (*Save and add another*) | *Branch settings* (`/admin/branch`, 006 / 015) |
| 6. Invite staff | Name, e-mail, role(s), provider flag — **invitation link** to set a password | `/admin/users`; new invitation = single-use set-password link (like the reset flow) |
| 7. Prices & billing | Review seeded services, VAT, fees | `/admin/services`, `/admin/billing` |
| 8. Messaging | Connect WhatsApp / SMS or use platform defaults; check templates | `/admin/communication` |
| 9. First day | Register a patient, book, check in | Patients, Appointments, Today |

Target: a new clinic books its first appointment **within 15 minutes** of signing up; record the click count in the
feature's `quickstart.md` (`docs/rules.md` §6a).

---

## 9. Roadmap and next steps

### 9.1 Where these features fit

```
024 segmentation-consent  →  025 reporting-dashboard  →  026 pilot-readiness
        →  027 platform-super-admin (incl. tenancy foundation P0)
        →  028 landing-page-onboarding
        →  029 subscription-billing
        →  030 tenant-data-lifecycle-domains (optional)
```

- **025 first**: the console's revenue and usage views reuse its reporting patterns and caching.
- **026 before any real tenant**: security audit, deployment configuration, backups and the demo seed are prerequisites
  for running two clinics in production; fold G1, G13, G14, G17, G18 into 026 if the owner prefers (**Decision D14**).
- **027 before 028**: self-sign-up without lifecycle enforcement, limits and per-tenant channels would let trials
  send WhatsApp from the operator's number with no ceiling.
- **029 can run in parallel with 028** once 027's plans and subscriptions exist; until then trials convert by bank
  transfer recorded in the console.

### 9.2 Spec Kit preparation

The MVP spec has no SaaS section and `phases.md` has no SaaS phase, while every `/speckit-specify` prompt must cite
both (constitution I and II). Before 027:

1. **Amend the MVP spec** (v1.19+): add **§25 "Platform (SaaS) Administration"** (entities of §7.4, tenant status
   machine, plans / limits / entitlements, platform endpoints, rules), amend §5 (status and plan become
   platform-controlled; `POST /organizations` moves to the platform), §6 (platform realm), §13 rule 21 (per-tenant
   channels), §17 (`impersonator_id`), §19 (per-organisation numbering), §20 (platform roles; plan entitlements), §23
   ("Multi-tenancy / SaaS" in scope), App. B (new variables).
2. **Add `phases.md` Phase 7 — SaaS Platform** with items: tenant isolation hardening; per-organisation numbering;
   platform admin realm; tenants console; tenant lifecycle; plans, limits and entitlements; usage metering; feature
   flags; announcements; support tools and impersonation; platform health; per-tenant messaging channels; landing page;
   self-service sign-up; onboarding wizard; staff invitations; subscription billing; dunning; revenue metrics; tenant
   export and deletion; tenant domains.
3. **Amend the constitution** (MINOR): new public routes (sign-up, verification, invitation acceptance, payment
   webhook) and the platform realm as a second authentication realm.
4. Add the four prompts below to `specs/README.md`.

### 9.3 Prerequisite refactors (P0)

| # | Refactor | Where |
|---|---|---|
| R1 | Check every `branch_id` override against the caller's organisation; make organisation parameters required in repositories; add an architecture test | `modules/patient/patient.controller.ts` (list, quick search, advanced search), `patient.repository.ts`, `waitlist.service.ts` `listWaitlist`, any `q.branch_id ?? actor.branch_id` |
| R2 | Per-organisation numbering: add `organization_id` to `patients`, `encounters`, `treatment_plans` (data step from the branch), unique `(organization_id, number)`; appointments from `nextSequence` | `prisma/schema.prisma`, `shared/sequence.ts`, `appointment.repository.nextAppointmentNumber` |
| R3 | Tenant status enforcement (sign-in, refresh, per request, jobs) and removal of `status` / `subscription_plan` from the tenant allow-list; `POST /organizations` to the platform | `auth.service.ts`, `middleware/role.middleware.ts`, `organization.constants.ts`, `communication.triggers.ts`, `billing.service.markOverdue` |
| R4 | Limits enforcement middleware and plan-filtered permissions | `middleware/` (new `enforceLimit`, `requireFeature`), `permission.service.effectivePermissions` |
| R5 | Per-tenant provider credentials (encrypted), webhook routing by `phone_number_id`, per-tenant sender / reply-to | `shared/channels/*`, `modules/webhook/*`, `modules/communication/*`, `shared/mailer.ts` |
| R6 | S3-compatible storage driver | `shared/storage.ts`, `config/env.ts` (`STORAGE_DRIVER=s3`, `S3_*`) |
| R7 | `impersonator_id` on audit entries | `modules/audit/*`, migration |
| R8 | Production baseline: CORS allowlist, security headers, IP rate limits on public routes, deep health / readiness, error tracking | `app.ts`, `shared/rate-limit.ts` |
| R9 | Track the Cairo fonts in git (fix `.gitignore`) | `.gitignore` (`Fonts/`), `client/public/fonts/cairo/*` |
| R10 | Branch switcher and per-user branch access (for the multi-branch tier) | spec §6 rule 4, `users`, client shell |
| R11 | Tenant-aware links in mails (`CLIENT_URL` per tenant domain) | `auth.service.forgotPassword`, invitations |

### 9.4 Ready-to-paste prompts

#### 027 — platform-super-admin

```
/speckit-specify Platform super-admin and tenant lifecycle — implements MVP Spec §25 Platform (SaaS) Administration (new, MVP amendment v1.19: PlatformAdmin, Plan, Subscription, TenantUsageDaily, FeatureFlag, TenantFeatureOverride, TenantLimitOverride, Announcement, PlatformAuditLog, ImpersonationSession and TenantChannelSetting entities; tenant status machine trialing → active → past_due → suspended → cancelled with read-only suspension; plan limits and feature entitlements; all /api/v1/platform/* endpoints) and amends §5 (Organization status and subscription_plan become platform-controlled and leave the tenant's PUT /organizations/:id; POST /organizations moves to the platform), §6 (a separate platform authentication realm with mandatory TOTP MFA and an IP allowlist), §13 rule 21 (channel credentials per organisation, encrypted, with platform defaults from App. B; the WhatsApp webhook routes by phone number id), §17 (impersonated actions carry impersonator_id in the tenant's audit log), §19 (patient, encounter, plan and appointment numbers unique per organisation) and §20 (platform roles outside the clinic matrix; plan entitlements intersect role grants); covers phases.md Phase 7 "Tenant isolation hardening", "Per-organisation numbering", "Platform admin realm", "Tenants console", "Tenant lifecycle", "Plans, limits and entitlements", "Usage metering", "Feature flags", "Announcements", "Support tools and impersonation", "Platform health" and "Per-tenant messaging channels". P0 user stories first: every branch_id override checked against the caller's organisation (patients list and search, waitlist), per-organisation numbering migrations with data steps, requireActiveTenant at sign-in / refresh / every request and in the jobs, enforceLimit and plan-filtered permissions. Console screens: overview, tenants list and detail, plans, usage and limits, health and BullMQ queues, support tools (reset owner password, resend invite, unlock, revoke sessions, time-boxed read-only impersonation with a reason), feature flags, bilingual announcements in the tenant bell (registerAlertSource), platform audit log, settings. Every platform request recorded in an immutable platform audit log; no patient data on platform screens; every string in English and Arabic.
```

#### 028 — landing-page-onboarding

```
/speckit-specify Landing page and self-service onboarding — implements MVP Spec §25 (v1.19: public sign-up with e-mail and phone verification, tenant provisioning through one provisionTenant service reusing createOrganization, the main branch, the owner account, seedBranchServices and the communication and catalogue seeds, a trial on a public Plan, an onboarding checklist, staff invitations by single-use e-mail link) and §6 (an invitation is accepted like rule 10's password reset and signs the user in), plus a public marketing site; covers phases.md Phase 7 "Landing page", "Self-service sign-up", "Onboarding wizard", "Staff invitations" and Phase 6 "User documentation / guide" (partial). An Arabic-first bilingual static site (Arabic at /, English at /en/, hreflang) in its own workspace on the client design tokens and the self-hosted Cairo font: header, hero, problem and solution, value propositions, feature blocks with real screenshots (Today board, patient hub, guided visit, dental chart, periodontal charting, treatment plans, WhatsApp reminders, insurance and VAT, security and audit, documents and data exchange), pricing read from the public plans, FAQ, testimonials placeholder, call to action (free trial, book a demo), footer and legal pages (privacy policy with the PDPL notice, terms, data processing agreement, security, sub-processors). Sign-up and verification routes are rate-limited by IP and protected against bots; the constitution's public-route list gains them (MINOR amendment). The onboarding checklist links the existing settings pages (organisation, branch hours and rooms, users, services and billing, communication) and a new clinic books its first appointment within 15 minutes. No claim the product cannot back (ZATCA, NPHIES, HIPAA, mobile apps, Hijri calendar); every string in English and Arabic.
```

#### 029 — subscription-billing

```
/speckit-specify Subscription billing for clinics — implements MVP Spec §25 (v1.19: platform invoices, payments, plan changes with proration, trial conversion, renewals and dunning; a payment-gateway port with one KSA-capable driver (Moyasar or Tap — owner decision) for mada, Visa, Mastercard and Apple Pay with card-on-file renewals; bank-transfer invoices for yearly and enterprise plans; the operator's own B2B tax invoices issued as ZATCA Phase 2 e-invoices through an e-invoicing provider; VAT 15 %; amounts in SAR) and §18 (Subscription and platform-invoice state machines); covers phases.md Phase 7 "Subscription billing", "Dunning and suspension" and "Revenue metrics (MRR/ARR/churn)". A failed renewal retries on a schedule and notifies the clinic's Owner; after the grace period the tenant becomes read-only (records stay readable and exportable, nothing is deleted); the tenant Owner sees plan, usage against limits, invoices and payment method on a Subscription page; every payment-provider callback is signature-checked like §13 rule 22 and recorded; the console gains MRR, ARR, churn and trial-conversion figures. Every route RBAC-guarded (tenant Owner or platform finance), audited, and every string in English and Arabic.
```

#### 030 — tenant-data-lifecycle-domains (optional)

```
/speckit-specify Tenant data lifecycle and domains — implements MVP Spec §25 (v1.19: whole-tenant export as JSON / CSV plus files from the organisation's storage prefix, scheduled deletion after a retention period with Owner confirmation, PDPL data-subject requests recorded and answered, backups and restore drills documented) and §5 (an organisation slug; tenant subdomains and verified custom domains with automatic TLS; CORS and mail links per tenant domain); covers phases.md Phase 7 "Tenant export and deletion" and "Tenant domains". Medical-record retention rules decide what deletion removes and when (legal review recorded in research.md); every export and deletion is audited in both the tenant and the platform audit logs; every string in English and Arabic.
```

---

## 10. Glossary and status snapshot

### 10.1 Glossary

| Term | Meaning |
|---|---|
| **Organisation** | The tenant: one clinic business. Owns users, roles, settings and numbering. |
| **Branch** | A physical site of an organisation (hours, holidays, rooms, price list, country). |
| **Provider** | A user flagged `is_provider` (dentist / doctor) — the only users who open and complete visits. |
| **Encounter / visit** | One clinical visit of a patient with a provider (`ENC-` number). |
| **Finding** | A row on a visit: diagnosis, symptom, sign or chronic condition, optionally coded from the catalogue. |
| **Odontogram / dental chart** | The tooth chart; Basic (occlusal arch) or Advanced (side view with roots + top view). |
| **Universal / FDI / Palmer** | Tooth numbering systems (US, international ISO 3950, quadrant notation); storage is Universal 1–32 + FDI 51–85. |
| **ICDAS** | International Caries Detection and Assessment System (0–6), recorded per surface. |
| **Perio exam** | A dated periodontal chart: six sites per tooth (depth, margin, bleeding, suppuration), mobility, furcation. |
| **CAL / BOP** | Clinical attachment level (depth + margin, computed) / bleeding on probing. |
| **Staging / grading** | 2018 AAP/EFP periodontitis classification; suggested, confirmed by the clinician. |
| **Recall interval** | Months until the next periodontal maintenance (Ramseier 2019 rules). |
| **Intake** | Vital signs and body measures taken before the provider sees the patient. |
| **Follow-up** | A provider's request to see the patient again; listed until booked. |
| **Visit category** | New consultation or follow-up (within the organisation's follow-up window); decides the consultation fee. |
| **Coverage / file type** | How a patient pays: cash, discount or insurance (company, co-pay %). |
| **Co-pay** | The patient's percentage of an insured service (medication co-pay separately). |
| **Credit note / credit due** | A reduction of an issued invoice (`CN-`); a negative balance owed back to the patient or insurer. |
| **No-charge visit** | A completed visit with nothing to bill (free follow-up, covered by plan, or waived). |
| **Insurer receivable** | The insurer share still unpaid, aged per company. |
| **Template / trigger / automation** | A message text with placeholders / an event that sends one / the per-organisation switch and channels for it. |
| **Send window** | Hours in which automatic messages may be sent (default 08:00–21:00). |
| **Consent** | Per-patient opt-ins for WhatsApp, SMS, e-mail and marketing. |
| **Notification vs alert** | Stored staff notification (023) vs alert computed from data at read time (021); both in the bell. |
| **System role / custom role** | One of the six built-in roles / a role the clinic creates. |
| **Scope** | `all`, `own`, `summary`, `financial` — how far a grant reaches. |
| **Audit entry** | Immutable record of a write, sign-in / out, sensitive read, export or print. |
| **Platform admin** *(Proposed)* | An operator of the SaaS, outside every clinic. |
| **Plan / subscription** *(Proposed)* | A priced package with limits and features / a tenant's contract on a plan. |
| **MRR / ARR / churn** *(Proposed)* | Monthly / annual recurring revenue / the share of customers or revenue lost per period. |
| **Impersonation** *(Proposed)* | A platform admin acting as a clinic user, time-boxed and audited. |
| **Feature flag / entitlement** *(Proposed)* | A switch for a feature, globally or per tenant / what a plan includes. |
| **PDPL** | Saudi Personal Data Protection Law (health data is sensitive data). |
| **ZATCA / Fatoora** | Saudi Zakat, Tax and Customs Authority / its e-invoicing programme (Phase 2 = integration). |
| **NPHIES** | Saudi national platform for health insurance claims — not integrated. |
| **mada** | Saudi debit card network — expected by Saudi payers. |
| **BSP / WABA** | WhatsApp Business Solution Provider / WhatsApp Business Account. |

### 10.2 Status snapshot (2026-10-08)

| Item | Value |
|---|---|
| Features merged into `master` | **001–023** (incl. 010 amendments A and B), plus `bugfix/no-charge-visits`, `bugfix/nested-modal-escape`, `feat/time-format-preference`, `feat/patient-gender-required` |
| Last merge | `39b154a` — 023 communication center |
| MVP spec / constitution | v1.18 / 1.1.0 |
| Server tests | **187 suites / 3,670 tests** (Jest + Supertest, real Postgres + Redis) |
| Client tests | **211 files / 2,057 tests** (Vitest + RTL; 1 pre-existing skip) |
| Schema | 51 models, 76 enums, 28 migrations |
| Permissions | 57 resource × action pairs over 24 resources; 6 system roles |
| Server modules / client pages | 40 / 38 (+ dev gallery) |
| `phases.md` | Phase 0 8/10 · Phase 1 22/22 · Phase 2 11/11 · Phase 3 all items · Phase 4 12/12 · Phase 5 7/13 · Phase 6 1/11 |
| Pending owner walks | M21–M29 (documents, 013–021 quickstarts), 022 print / PDF actions, 023 real WhatsApp / SMS / SMTP accounts |
| Next | 024 segmentation-consent → 025 reporting-dashboard → 026 pilot-readiness → (Proposed) 027–030 |
| Deployment | Local development only; no Dockerfile, CI or production environment |

---

## Appendix A — Decisions and open questions for the owner

| ID | Decision / question | Options | Recommendation |
|---|---|---|---|
| D1 | Tenancy model | Keep shared schema + application filters; add Postgres RLS; schema- or database-per-tenant | Keep the shared schema, fix G1/G2, add RLS later as defence in depth |
| D2 | Where the platform console lives | Separate small app on `admin.<domain>`; a second entry of the client build; routes inside the clinic app | Separate entry / app, separate origin |
| D3 | Hosting region and provider for Saudi health data | In-Kingdom cloud region or local provider vs. nearby regions | Decide with legal advice on PDPL transfer rules and health-sector rules (**Uncertain**) before any real clinic |
| D4 | Pricing and what is metered | Per clinic tier vs per provider seat; message quotas vs pass-through billing; storage caps; overage vs hard caps | Tiers with included messages and storage, hard caps with an upgrade prompt for v1 |
| D5 | Trial | Length (14 / 30 days), card required or not, features in trial | 14 days, no card, Clinic-plan features |
| D6 | WhatsApp model | Platform-shared number (BSP) for everyone; each clinic connects its own WABA (embedded sign-up); both | Own number for paid plans, shared number only for trials — needs G9 |
| D7 | Payment gateway for subscriptions | Moyasar, Tap, HyperPay, PayTabs, Checkout.com; bank transfer for annual | One KSA gateway with mada + Apple Pay + tokenised renewals; verify terms (**Uncertain**) |
| D8 | Impersonation policy | Not allowed; read-only with reason; full with clinic approval | Read-only with reason and banner; full only with the Owner's in-app approval |
| D9 | Domains | Single `app.<domain>`; per-tenant subdomain; custom domains for Enterprise | Single app domain first; subdomains / custom domains in 030 |
| D10 | Data retention vs deletion (PDPL vs medical-record retention) | Delete on cancellation after N days; anonymise; hand over and delete | Export handed to the clinic, deletion after a contractual period — legal review |
| D11 | One e-mail across several clinics | Keep global uniqueness; per-organisation uniqueness with a tenant chooser | Keep global for v1 |
| D12 | Brand name and domain | — | Needed before the landing page ("Clinic System" is a placeholder) |
| D13 | Landing analytics and cookies | None; privacy-friendly analytics; full marketing stack with consent banner | Privacy-friendly, cookie-light |
| D14 | Where the P0 hardening goes | Inside 026 pilot-readiness; first stories of 027 | Security-only items (G1, G13, G14, G17, G18) in 026; tenancy items in 027 |
| D15 | ZATCA scope | Operator's own invoices only; also clinics' patient invoices (Phase 2 integration per clinic) | Operator invoices in 029; patient-invoice e-invoicing as its own feature — tax advice needed (**Uncertain**) |
| D16 | Suspension semantics | Locked out; read-only; read-only + export | Read-only + export (clinics must reach their records) |

## Appendix B — Findings from the code review behind this document

Observed in code while writing this overview; **not run or confirmed by tests** — each deserves a test before a fix.

1. **Cross-tenant patient list / search by branch id** — `server/src/modules/patient/patient.controller.ts`
   (`getPatients`, `searchPatients`, `advancedSearch`) take `branch_id` from the query / body and pass it to
   `patient.service` (`listPatients`, `searchPatients`, `advancedSearch`) without checking that the branch belongs to
   the caller's organisation. A user who knows another tenant's branch UUID could list or search its patients.
   `waitlist.service.listWaitlist` likewise expires entries on the requested branch before its organisation-scoped
   read. Billing (`billing.service.ts`, `repo.branchOf`) and the Today board (`findBranchWithOrganization`) show the
   correct pattern.
2. **Tenant-controlled plan and suspension** — `status` and `subscription_plan` are in `ORGANIZATION_UPDATABLE_FIELDS`
   (`organization.constants.ts`), so a clinic Owner can change them through `PUT /organizations/:id`; nothing reads
   them for access decisions.
3. **Orphan organisations** — `POST /organizations` is open to any Owner (`organization:write`) and creates an
   organisation with no branch and no user that its creator cannot read afterwards.
4. **Global uniqueness vs per-organisation counters** — `patients.patient_number`, `encounters.encounter_number`,
   `treatment_plans.plan_number` are `@unique` across the database while their counters are per organisation
   (`shared/sequence.ts`): a second organisation with the default `P-` prefix collides on its first patient.
   `appointment_number` comes from one global Postgres sequence.
5. **Global messaging identity** — channel providers, the WhatsApp phone number id / app secret, the SMS sender and
   `EMAIL_FROM` are environment variables shared by every organisation.
6. **Fonts not in the repository** — `.gitignore` contains `Fonts/`; on this Windows checkout it matches
   `client/public/fonts/` (`git check-ignore` confirms) and `git ls-files` lists no Cairo file. A fresh clone or a CI
   build would ship without the font that `client/src/styles/fonts.css` and `index.html` preload.
7. **Shallow production baseline** — `app.use(cors())` with no origin list, no security-headers middleware, a
   `/health` that does not check the database or Redis, stdout-only logs, no IP rate limiting on `/auth/*`.
8. **Documentation drift** — `CLAUDE.md` still says "46 models + 69 enums" (now 51 / 76); `docs/status-report.md`
   §0 still lists the pre-renumbering backlog (016 = billing, …); the status report's feature log marks 015, 019, 020
   as "not yet merged" although `git log` shows all three merged.
