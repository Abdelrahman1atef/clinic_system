# 10 — Owner, legal, provider and clinical sign-offs

**Commit:** `75bdd10`. This sheet lists decisions and production-only verifications that **no agent can supply**.
Nothing below has been approved by this audit. Every row maps to `docs/operations/go-live-checklist.md` (line / item
id) where one exists; rows marked **NEW** are missing from that checklist and should be added to it.

Legend — **OWNER / LEGAL / CLINICIAN / PROVIDER / ACCOUNTANT ACTION REQUIRED**. "Blocks" = pilot (P) / launch (L).

> **Status note, 2026-10-26 (feature 044, Wave 1 engineering, MVP v1.42)** — the rows stay as audited; what changed under
> them: **F-3** placeholder seller data is now refused at start-up with a real e-invoicing provider, and the sandbox
> provider needs `ALLOW_SANDBOX_EINVOICING=true` in production with every platform PDF titled *Test document — not a tax
> invoice* (FIN-03) — F-2 / F-3 themselves remain owner decisions. **P-2** the engineering half is done (app secret required
> for a hand-connected number, its webhook address shown in the console, the shared route on with `META_APP_SECRET`) — the
> real-phone STOP walk remains. The waiting-hall screen opens with its own link, never a staff session (TEN-01), so the
> *display* call mode no longer needs to be kept off in the pilot. Owner follow-ups: `docs/todo-later.md` *044 launch
> blockers follow-ups*.
>
> **Status note, 2026-10-27 (feature 045, MVP v1.43)** — **F-6** answered by the owner on 2026-10-26: full three-decimal
> support, not a sign-up restriction. 045 stores, computes, validates and shows KWD / BHD / OMR / JOD clinic money in fils
> (§12 rule 36); sign the row once 045 is merged and a test clinic in one of those currencies has been walked
> (`docs/todo-later.md` *045 three-decimal currencies*).
>
> **Status note, 2026-10-27 (feature 046, MVP v1.44)** — **C-7** answered by the owner: a check-in before (or after) the
> booked day is allowed after a warning — the appointment moves to today and is paid before the visit — and a no-show before
> its time asks first and can be undone (CLN-03); a reopened visit leaves its appointment Completed (CLN-12); a doctor's day
> can be moved or cancelled in one go (CLN-14). Sign C-7 after the walk in `docs/todo-later.md` *046*.

## 1. Legal and compliance (counsel)

| # | Decision / approval | Checklist | Blocks | Evidence required | Owner | Date | Signature |
|---|---|---|---|---|---|---|---|
| L-1 | Lawful basis and controller/processor roles for patient health data in the pilot; DPA signed with the pilot clinic | **NEW** | P, L | signed DPA, counsel memo | LEGAL + OWNER | | |
| L-2 | Hosting provider and **region** (data residency, PDPL transfer rules) — decision D3, incl. the **backup remote's region** | A1 (l.13), G5 (l.99-100) | P, L | written decision | OWNER + LEGAL | | |
| L-3 | Privacy notice, terms, DPA template (drafts pending review) before `SIGNUP_ENABLED` | **NEW** (I3 l.120-121 has no legal gate) | L (P if the pilot clinic uses public pages) | approved text versions | LEGAL | | |
| L-4 | Retention schedule: tenant data after cancellation (`TENANT_RETENTION_DAYS`, D10 placeholder 90 days), clinical records, invoices (clinic tax records are deleted with the tenant), audit logs (immutable, contain clinical values — CLN-07), backups of deleted clinics (C7-19) | K1 (l.138) | P, L | schedule + config value | LEGAL + OWNER | | |
| L-5 | PDPL data-subject process: 30-day deadline wording, access-request output (no full-record tool — CLN-11) | **NEW** | L | approved procedure | LEGAL | | |
| L-6 | Marketing consent wording, STOP handling, one shared sender for several clinics (MSG-07) | **NEW** | P if campaigns are used | approved wording | LEGAL | | |
| L-7 | Public-site claims: "encrypted backups … tested restores" is false today (BKP-03, BKP-02) | **NEW** | L | corrected copy | OWNER | | |
| L-8 | Incident / breach notification duty and contact (regulator, clinics, patients) | D4 (l.45) partially | P, L | named contact + procedure | LEGAL + OWNER | | |

## 2. Money, tax and providers

| # | Decision | Checklist | Blocks | Owner | Date | Signature |
|---|---|---|---|---|---|---|
| F-1 | Payment gateway choice and merchant contract (D7); until then `PAYMENT_GATEWAY=none`, no card billing | J1 (l.127-128) | L | OWNER + PROVIDER | | |
| F-2 | ZATCA onboarding (CSR → compliance CSID → production CSID, EGS unit) **or** a written decision not to issue platform tax invoices yet (sandbox reports "cleared") | J2 (l.129-130) | L (P if platform invoices are issued) | OWNER + LEGAL + PROVIDER | | |
| F-3 | Seller legal entity, VAT and CR numbers, address (D12) — placeholders are not refused (FIN-03) | J3 (l.131-132) | L | OWNER + LEGAL | | |
| F-4 | Prices and public plans (D4); VAT-inclusive/exclusive labelling on the public site | **NEW** | L | OWNER + ACCOUNTANT | | |
| F-5 | VAT treatment per operating country; citizen exemption (exempt vs zero-rated); defaults for non-KSA clinics (FIN-07) | E5 (l.59) partially | P (pilot clinic's settings), L | ACCOUNTANT | | |
| F-6 | Whether to accept KW/BH/OM/JO clinics before 3-decimal currencies are supported (FIN-04) | **NEW** | L | OWNER | | |
| F-7 | Clinic patient e-invoicing obligations (ZATCA for clinics as sellers); cancellation of issued invoices (FIN-14); discount presentation (FIN-05) — the 14 questions in `evidence/C5-finance.md` §(f) | **NEW** | P (pilot clinic's invoices), L | ACCOUNTANT + LEGAL | | |
| F-8 | Who may hold *Invoices — Discount*; maximum discount; whether the front desk may edit line prices (FIN-06) | E5 | P | OWNER | | |
| P-1 | Meta Business verification, WhatsApp Tech Provider / Embedded Signup approval, approved templates with names and parameter order (MSG-05) | G4 (l.97-98) | P if WhatsApp is used | OWNER + PROVIDER | | |
| P-2 | Webhook URL + app secret per connection mode; real-phone STOP walk (MSG-01, MSG-02) | **NEW** | P if marketing is used | ENGINEER + OWNER | | |
| P-3 | SMS gateway account and sender IDs (incl. promotional sender), regulatory registration | **NEW** | P if SMS is used | OWNER + PROVIDER | | |
| P-4 | SMTP relay with SPF/DKIM/DMARC; `SMTP_HOST` set (otherwise resets/invitations are silently dropped) | **NEW** | P | ENGINEER + PROVIDER | | |

## 3. Security, keys and operations

| # | Item | Checklist | Blocks | Owner | Date | Signature |
|---|---|---|---|---|---|---|
| S-1 | Offline age key pair generated; two custodians; sealed copies | C2 (l.35) | P | OWNER | | |
| S-2 | Platform master key file backed up separately (encrypted, off-host) | G2 (l.95) | P | OWNER + ENGINEER | | |
| S-3 | Backup bucket with Object Lock / versioning and **write-only** server credentials (OPS-02); S3 documents versioned (OPS-03) | C1 (l.34) partially | P | OWNER + PROVIDER | | |
| S-4 | AUD-10 decision: rclone `crypt` remote for documents, or accept plain documents at the provider (BKP-03) | **NEW** | P | OWNER + LEGAL | | |
| S-5 | Restore drill K1 passed with the key holder; RTO/RPO recorded | C3 (l.36) | P | OWNER + ENGINEER | | |
| S-6 | External uptime monitor on `/health/ready`; backup dead-man switch; on-call person named and has read incident-response | D1, D2, D4 (l.42-45) | P | OWNER | | |
| S-7 | Observability stack on, `GRAFANA_ALERT_EMAILS` set, each alert drilled (K2) | D5 (l.46) | L (P recommended) | ENGINEER | | |
| S-8 | Re-enable GitHub CI or record the local gate log for the deployed SHA; branch protection decision | F1, F2 (l.68-69) | P (log), L (CI) | OWNER | | |
| S-9 | `PLATFORM_ALLOWED_IPS` (space-separated — commas break Caddy, OPS-06), first platform owner + second owner, passkeys | G1, G3, H4 (l.94-110) | P | OWNER | | |
| S-10 | Clinic Owner/Admins enrolled in second factor with recovery codes saved | H5 (l.111) | P | CLINIC OWNER | | |
| S-11 | `clinic_system.rar` inspected and moved out of the working tree (SEC-09) | **NEW** | P | OWNER | | |
| S-12 | Hall-TV decision: no *display* call mode until a display-only credential exists, or a locked-down kiosk with a minimal role (TEN-01) | **NEW** | P if display mode | OWNER | | |
| S-13 | Session timeout policy for clinic staff (SEC-05) | **NEW** | L | OWNER | | |

## 4. Clinical governance (licensed clinician)

| # | Item | Blocks | Owner | Date | Signature |
|---|---|---|---|---|---|
| C-1 | Tooth-notation policy and labels on screens/prints after CLN-02 / CLN-06 are fixed | P | CLINICIAN | | |
| C-2 | Display of imported medical notes and alert rules (CLN-01, "no known allergies") | P | CLINICIAN | | |
| C-3 | Dental catalogue (202 ICD-10-CM K00–K14 + symptoms/signs/chronic) — D18 | P | CLINICIAN | | |
| C-4 | Perio 2018 implementation, missing-input behaviour, last-write-wins notice (CLN-05) | P if perio is used | CLINICIAN | | |
| C-5 | Dermatology catalogue, DM5 flag, DM6 consent, DM7 biopsy loop (CLN-10) — 038 is **beta** | before derm is offered | CLINICIAN | | |
| C-6 | Finding-suggestion rules, intake ranges, adult chart age, visit report contents, text-suggestion starter wording, multi-tooth rules | P | CLINICIAN | | |
| C-7 | W-05 decision: may check-in / no-show happen before the appointment's day (CLN-03) | P | OWNER + CLINICIAN | | |

Full list (19 items) in `04-clinical-and-financial-integrity.md` §3.

## 5. Pilot operations

| # | Item | Checklist | Owner | Date | Signature |
|---|---|---|---|---|---|
| O-1 | Clinic onboarding: organisation profile, branch, rooms, hours, staff, services/prices, billing settings, templates | E1–E6 (l.55-60) | OWNER + CLINIC | | |
| O-2 | Existing patients imported (only after CLN-01) or declined | E7 (l.61) | CLINIC | | |
| O-3 | Staff training (front desk, doctors, accountant) in Arabic and English | **NEW** | OWNER | | |
| O-4 | Manual UAT matrix of `05` §6 executed and signed | **NEW** | OWNER + TESTER | | |
| O-5 | Support contacts (`SUPPORT_*`) and in-app Help verified | A6, D3 | OWNER | | |
| O-6 | Pilot-exit criteria agreed (`docs/operations/pilot-exit.md`) | sign-off (l.155) | OWNER | | |

## 6. Production-only verification steps (cannot be done in this repository)

1. Run `node dist/cli/rls-check.js` **as `clinic_app`** on production after every deploy (exit 0).
2. Run grants/ownership SQL from `evidence/C1-rls-tenancy.md` §(l) on production (no table owned by `clinic_app`,
   no SELECT on platform tables after SEC-07 is fixed).
3. Run `identity-check` before/after any identity migration **as the owner or bypass role** (DOC-01).
4. Restore drill K1 from the real off-site remote with the real key holder.
5. Alert drill K2 end to end to a phone, not only e-mail.
6. Real-phone STOP and delivery-report walk per connection mode.
7. TLS: certificates for app/admin/public hosts and, if enabled, on-demand clinic addresses; `TLS_ASK_TOKEN` set.
8. Confirm `PLATFORM_ALLOWED_IPS` refuses an outside address at both Caddy and API.
