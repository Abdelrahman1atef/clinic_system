# Clinic Management System — User Stories & Operational Workflows Guide

> **Authoritative Operational Reference**
> **Scope:** Bilingual (Arabic / English) Dental & Polyclinic Management Platform, sold to clinics as a subscription service
> **Architecture:** Multi-tenant, multi-branch SaaS — Express/Prisma backend (one database, every clinic kept apart by row-level security), React/Vite clinic app, React/Vite operator console (`admin/`), Astro public site (`landing/`)
> **Version Alignment:** MVP Specification v1.63 - these stories are aligned up to feature 064 (v1.63; section 15 covers features 042-064, and features 049, 050 and 053 have full stories above); earlier alignment v1.40 (feature 041 - the waiting-room table; 040 text suggestions; 039 payment before the waiting room). Earlier alignment: v1.34 (up to feature 038 — the dermatology module, in beta; 037 — the front desk from the tester's notes; 036 — the public site's body figure; 035 — identity and memberships) / Production System Baseline

---

## Table of Contents

1. [Introduction & Role Architecture](#1-introduction--role-architecture)
2. [Global System Workflows & State Machines](#2-global-system-workflows--state-machines)
3. [Persona 1: Receptionist / Front Desk Staff](#3-persona-1-receptionist--front-desk-staff)
   - [US-REC-01: Quick & Comprehensive Patient Registration](#us-rec-01-quick--comprehensive-patient-registration)
   - [US-REC-02: Duplicate Patient Detection & Resolution](#us-rec-02-duplicate-patient-detection--resolution)
   - [US-REC-03: Appointment Booking & Slot Availability Search](#us-rec-03-appointment-booking--slot-availability-search)
   - [US-REC-04: Patient Arrival, Check-In & Queue Management](#us-rec-04-patient-arrival-check-in--queue-management)
   - [US-REC-05: Front-Desk Vital Signs Intake](#us-rec-05-front-desk-vital-signs-intake)
   - [US-REC-06: Waitlist Management & Conversion](#us-rec-06-waitlist-management--conversion)
   - [US-REC-07: Appointment Cancellation & No-Show Tracking](#us-rec-07-appointment-cancellation--no-show-tracking)
   - [US-REC-08: Follow-Up & Recall Scheduling](#us-rec-08-follow-up--recall-scheduling)
   - [US-REC-09: Front-Desk Invoice Creation & Payment Collection](#us-rec-09-front-desk-invoice-creation--payment-collection)
   - [US-REC-10: Patient Direct Messaging (WhatsApp / SMS)](#us-rec-10-patient-direct-messaging-whatsapp--sms)
   - [US-REC-11: Front-Desk Workspace — Dashboard Tabs, Waiting Room & Appointment Waitlist](#us-rec-11-front-desk-workspace--dashboard-tabs-waiting-room--appointment-waitlist)
   - [US-REC-12: The Waiting-Hall Screen](#us-rec-12-the-waiting-hall-screen)
   - [US-REC-13: Counting My Collections and Handing Over the Cash](#us-rec-13-counting-my-collections-and-handing-over-the-cash-v148)
   - [US-REC-14: Handing Over Today's Prescription](#us-rec-14-handing-over-todays-prescription-v151)
4. [Persona 2: Dental Assistant / Chairside Nurse](#4-persona-2-dental-assistant--chairside-nurse)
   - [US-AST-01: Operatory Preparation & Daily Queue Inspection](#us-ast-01-operatory-preparation--daily-queue-inspection)
   - [US-AST-02: Chairside Clinical Intake Recording](#us-ast-02-chairside-clinical-intake-recording)
   - [US-AST-03: Chairside Scribing — Symptoms & Signs Documentation](#us-ast-03-chairside-scribing--symptoms--signs-documentation)
   - [US-AST-04: Chairside Periodontal Chart Recording](#us-ast-04-chairside-periodontal-chart-recording)
   - [US-AST-05: Clinical Document & Radiograph Uploading](#us-ast-05-clinical-document--radiograph-uploading)
   - [US-AST-06: Photographing Skin Lesions and Recording Observations](#us-ast-06-photographing-skin-lesions-and-recording-observations)
5. [Persona 3: Doctor / Dentist / Clinical Provider](#5-persona-3-doctor--dentist--clinical-provider)
   - [US-DOC-01: Reviewing the Patient Hub & Clinical Timeline](#us-doc-01-reviewing-the-patient-hub--clinical-timeline)
   - [US-DOC-02: Starting an Encounter (Scheduled vs. Walk-In)](#us-doc-02-starting-an-encounter-scheduled-vs-walk-in)
   - [US-DOC-03: Working Through the Visit Page — Cards and Section Buttons](#us-doc-03-working-through-the-visit-page--cards-and-section-buttons)
   - [US-DOC-04: Interactive Dental Charting (Odontogram)](#us-doc-04-interactive-dental-charting-odontogram)
   - [US-DOC-05: Diagnostic Coding (Bilingual Catalog & ICD-10)](#us-doc-05-diagnostic-coding-bilingual-catalog--icd-10)
   - [US-DOC-06: Procedure Documentation & Condition Resolution](#us-doc-06-procedure-documentation--condition-resolution)
   - [US-DOC-07: Comprehensive Periodontal Charting & Staging](#us-doc-07-comprehensive-periodontal-charting--staging)
   - [US-DOC-08: Treatment Planning (Phased & Multi-Disciplinary)](#us-doc-08-treatment-planning-phased--multi-disciplinary)
   - [US-DOC-09: Treatment Plan Acceptance & Patient Consent](#us-doc-09-treatment-plan-acceptance--patient-consent)
   - [US-DOC-10: Follow-Up Planning & Encounter Finalization](#us-doc-10-follow-up-planning--encounter-finalization)
   - [US-DOC-11: Clinical Exchange & Research Data Export](#us-doc-11-clinical-exchange--research-data-export)
   - [US-DOC-12: Provider Earnings & Personal Productivity Review](#us-doc-12-provider-earnings--personal-productivity-review)
   - [US-DOC-13: Mapping a Patient's Skin Lesions](#us-doc-13-mapping-a-patients-skin-lesions)
   - [US-DOC-14: Following a Lesion With Photographs](#us-doc-14-following-a-lesion-with-photographs)
   - [US-DOC-15: Biopsies Until the Patient Is Told](#us-doc-15-biopsies-until-the-patient-is-told)
   - [US-DOC-16: Dermatology Procedures, Settings and Courses](#us-doc-16-dermatology-procedures-settings-and-courses)
   - [US-DOC-17: Recording Periodontal Microbiology Samples](#us-doc-17-recording-periodontal-microbiology-samples)
   - [US-DOC-18: Writing and Printing a Prescription](#us-doc-18-writing-and-printing-a-prescription)
   - [US-DOC-19: Prescribing Faster — Sets, Repeat and Child Doses](#us-doc-19-prescribing-faster--sets-repeat-and-child-doses)
6. [Persona 4: Accountant / Billing Specialist](#6-persona-4-accountant--billing-specialist)
   - [US-ACC-01: Unbilled Visits Inspection & Invoice Generation](#us-acc-01-unbilled-visits-inspection--invoice-generation)
   - [US-ACC-02: Invoice Adjustments, Discounts & Insurance Splits](#us-acc-02-invoice-adjustments-discounts--insurance-splits)
   - [US-ACC-03: Multi-Method Payment Recording & Split Receipts](#us-acc-03-multi-method-payment-recording--split-receipts)
   - [US-ACC-04: Refund Processing & Credit Note Issuance](#us-acc-04-refund-processing--credit-note-issuance)
   - [US-ACC-05: Insurer Receivables & Claim Settlement](#us-acc-05-insurer-receivables--claim-settlement)
   - [US-ACC-06: End-of-Day Cash Register Closing (Cash Summary)](#us-acc-06-end-of-day-cash-register-closing-cash-summary)
   - [US-ACC-07: Financial & Revenue Reporting Analysis](#us-acc-07-financial--revenue-reporting-analysis)
7. [Persona 5: Clinic Administrator / Practice Manager](#7-persona-5-clinic-administrator--practice-manager)
   - [US-ADM-01: Staff User Provisioning & Credential Governance](#us-adm-01-staff-user-provisioning--credential-governance)
   - [US-ADM-02: Provider Shifts & Slot Allocation Configuration](#us-adm-02-provider-shifts--slot-allocation-configuration)
   - [US-ADM-03: Branch Working Hours & Holiday Calendar Management](#us-adm-03-branch-working-hours--holiday-calendar-management)
   - [US-ADM-04: Service Price List & Billing Rules Management](#us-adm-04-service-price-list--billing-rules-management)
   - [US-ADM-05: Clinical Catalog Customization](#us-adm-05-clinical-catalog-customization)
   - [US-ADM-06: Communication Templates & Automated Reminders Setup](#us-adm-06-communication-templates--automated-reminders-setup)
   - [US-ADM-07: Patient Segmentation & Marketing Campaigns](#us-adm-07-patient-segmentation--marketing-campaigns)
   - [US-ADM-08: Batch Patient Data Import & Migration](#us-adm-08-batch-patient-data-import--migration)
   - [US-ADM-09: System Audit Log & Forensic Inspection](#us-adm-09-system-audit-log--forensic-inspection)
   - [US-ADM-10: Inviting Staff by E-mail](#us-adm-10-inviting-staff-by-e-mail)
   - [US-ADM-11: Connecting the Clinic's WhatsApp Sender](#us-adm-11-connecting-the-clinics-whatsapp-sender)
   - [US-ADM-12: Recording Patients' Data Requests (PDPL)](#us-adm-12-recording-patients-data-requests-pdpl)
   - [US-ADM-13: Inviting Someone Who Already Has an Account](#us-adm-13-inviting-someone-who-already-has-an-account)
   - [US-ADM-14: Staff Who Also Work in Another Clinic](#us-adm-14-staff-who-also-work-in-another-clinic)
   - [US-ADM-15: Managing the Clinic's Text Suggestions](#us-adm-15-managing-the-clinics-text-suggestions)
   - [US-ADM-16: Keeping the Clinic's Drug List](#us-adm-16-keeping-the-clinics-drug-list)
   - [US-ADM-17: Keeping the Clinic's Prescription Sets](#us-adm-17-keeping-the-clinics-prescription-sets)
8. [Persona 6: Clinic Owner / Medical Director](#8-persona-6-clinic-owner--medical-director)
   - [US-OWN-01: Organization Identity & Legal Setup](#us-own-01-organization-identity--legal-setup)
   - [US-OWN-02: Role-Based Access Control (RBAC) Customization](#us-own-02-role-based-access-control-rbac-customization)
   - [US-OWN-03: Reopening Completed Periodontal Examinations](#us-own-03-reopening-completed-periodontal-examinations)
   - [US-OWN-04: Executive Business Intelligence & Clinic Analytics](#us-own-04-executive-business-intelligence--clinic-analytics)
   - [US-OWN-05: Cohort Data Export & Clinical Governance](#us-own-05-cohort-data-export--clinical-governance)
   - [US-OWN-06: Two-Step Sign-In (Second Factor)](#us-own-06-two-step-sign-in-second-factor)
   - [US-OWN-07: Onboarding Checklist on the Dashboard](#us-own-07-onboarding-checklist-on-the-dashboard)
   - [US-OWN-08: Plan and Usage Page](#us-own-08-plan-and-usage-page)
   - [US-OWN-09: Support Access & Support Session Approval](#us-own-09-support-access--support-session-approval)
   - [US-OWN-10: Subscribing to a Plan (Trial Conversion)](#us-own-10-subscribing-to-a-plan-trial-conversion)
   - [US-OWN-11: Paying a Failed Payment & Replacing the Card](#us-own-11-paying-a-failed-payment--replacing-the-card)
   - [US-OWN-12: Subscription Invoices (PDF with QR Code)](#us-own-12-subscription-invoices-pdf-with-qr-code)
   - [US-OWN-13: Changing Plan, Cancelling or Resuming the Subscription](#us-own-13-changing-plan-cancelling-or-resuming-the-subscription)
   - [US-OWN-14: Exporting All of the Clinic's Data](#us-own-14-exporting-all-of-the-clinics-data)
   - [US-OWN-15: Confirming or Withdrawing a Scheduled Deletion](#us-own-15-confirming-or-withdrawing-a-scheduled-deletion)
   - [US-OWN-16: The Clinic's Address Name](#us-own-16-the-clinics-address-name)
   - [US-OWN-17: Using Your Own Domain](#us-own-17-using-your-own-domain)
   - [US-OWN-18: Finishing the Clinic's Setup Before Work](#us-own-18-finishing-the-clinics-setup-before-work-v147)
9. [Persona 7: Patient (Patient Journey & Experience)](#9-persona-7-patient-patient-journey--experience)
   - [US-PAT-01: Appointment Confirmation & Pre-Visit Notice](#us-pat-01-appointment-confirmation--pre-visit-notice)
   - [US-PAT-02: WhatsApp 24-Hour & 2-Hour Arrival Reminders](#us-pat-02-whatsapp-24-hour--2-hour-arrival-reminders)
   - [US-PAT-03: Digital Treatment Plan Proposal Review](#us-pat-03-digital-treatment-plan-proposal-review)
   - [US-PAT-04: Electronic Receipt Delivery & Balance Transparency](#us-pat-04-electronic-receipt-delivery--balance-transparency)
   - [US-PAT-05: Marketing Opt-Out (WhatsApp STOP Protocol)](#us-pat-05-marketing-opt-out-whatsapp-stop-protocol)
10. [Persona 8: Every Signed-In Staff Member](#10-persona-8-every-signed-in-staff-member)
    - [US-ALL-01: Choosing Light, Dark or System Theme](#us-all-01-choosing-light-dark-or-system-theme)
    - [US-ALL-02: Reading Platform Announcements](#us-all-02-reading-platform-announcements)
    - [US-ALL-03: Understanding the Clinic Status Banner](#us-all-03-understanding-the-clinic-status-banner)
    - [US-ALL-04: Signing In on a Clinic's Address](#us-all-04-signing-in-on-a-clinics-address)
    - [US-ALL-05: Signing In Once When You Work in Several Clinics](#us-all-05-signing-in-once-when-you-work-in-several-clinics)
    - [US-ALL-06: Choosing a Clinic After Sign-In](#us-all-06-choosing-a-clinic-after-sign-in)
    - [US-ALL-07: Switching Clinic From the User Menu](#us-all-07-switching-clinic-from-the-user-menu)
    - [US-ALL-08: Joining Another Clinic With Your Existing Account](#us-all-08-joining-another-clinic-with-your-existing-account)
    - [US-ALL-09: Changing Your Sign-In E-mail](#us-all-09-changing-your-sign-in-e-mail)
    - [US-ALL-10: One Password and One Authenticator for All Your Clinics](#us-all-10-one-password-and-one-authenticator-for-all-your-clinics)
    - [US-ALL-11: Inserting Suggested Text Instead of Typing](#us-all-11-inserting-suggested-text-instead-of-typing)
11. [Persona 9: Prospective Clinic / Website Visitor](#11-persona-9-prospective-clinic--website-visitor)
    - [US-VIS-01: Exploring My Specialty on the Public Site](#us-vis-01-exploring-my-specialty-on-the-public-site)
    - [US-VIS-02: Requesting a Specialty That Is Not Ready](#us-vis-02-requesting-a-specialty-that-is-not-ready)
    - [US-VIS-03: Booking a Demo](#us-vis-03-booking-a-demo)
    - [US-VIS-04: Reading Pricing, Security & Legal Pages](#us-vis-04-reading-pricing-security--legal-pages)
    - [US-VIS-05: Starting a Free Trial (Self-Service Sign-Up)](#us-vis-05-starting-a-free-trial-self-service-sign-up)
    - [US-VIS-06: Unsubscribing from Lead E-mails](#us-vis-06-unsubscribing-from-lead-e-mails)
    - [US-VIS-07: Seeing My Workspace and Touring Real Screens](#us-vis-07-seeing-my-workspace-and-touring-real-screens)
12. [Persona 10: Platform Operator (Operator Console)](#12-persona-10-platform-operator-operator-console)
    - [US-OPS-01: Signing In to the Operator Console](#us-ops-01-signing-in-to-the-operator-console)
    - [US-OPS-02: Overview & Clinics List](#us-ops-02-overview--clinics-list)
    - [US-OPS-03: Reading a Clinic Page](#us-ops-03-reading-a-clinic-page)
    - [US-OPS-04: Suspending, Reactivating or Cancelling a Clinic](#us-ops-04-suspending-reactivating-or-cancelling-a-clinic)
    - [US-OPS-05: Creating a New Clinic](#us-ops-05-creating-a-new-clinic)
    - [US-OPS-06: Clinic Sending Channels](#us-ops-06-clinic-sending-channels)
    - [US-OPS-07: Staff Search & Sign-In Support Tools](#us-ops-07-staff-search--sign-in-support-tools)
    - [US-OPS-08: Support Sessions Inside a Clinic](#us-ops-08-support-sessions-inside-a-clinic)
    - [US-OPS-09: Plans, Limits & Feature Switches](#us-ops-09-plans-limits--feature-switches)
    - [US-OPS-10: Trials — Extend or Activate](#us-ops-10-trials--extend-or-activate)
    - [US-OPS-11: Specialty Registry & Clinic Specialties](#us-ops-11-specialty-registry--clinic-specialties)
    - [US-OPS-12: Leads, Demand & Funnel](#us-ops-12-leads-demand--funnel)
    - [US-OPS-13: Announcements to Clinics](#us-ops-13-announcements-to-clinics)
    - [US-OPS-14: System Health & Logging Drill](#us-ops-14-system-health--logging-drill)
    - [US-OPS-15: Platform Audit Log](#us-ops-15-platform-audit-log)
    - [US-OPS-16: Administrators, My Account & Passkeys](#us-ops-16-administrators-my-account--passkeys)
    - [US-OPS-17: Commerce — Subscriptions](#us-ops-17-commerce--subscriptions)
    - [US-OPS-18: Commerce — Platform Invoices](#us-ops-18-commerce--platform-invoices)
    - [US-OPS-19: Commerce — Bank-Transfer Subscriptions](#us-ops-19-commerce--bank-transfer-subscriptions)
    - [US-OPS-20: Commerce — Refunds and Credit Notes](#us-ops-20-commerce--refunds-and-credit-notes)
    - [US-OPS-21: Commerce — Revenue](#us-ops-21-commerce--revenue)
    - [US-OPS-22: A Clinic's Data Tab — Exports for the Owners](#us-ops-22-a-clinics-data-tab--exports-for-the-owners)
    - [US-OPS-23: Scheduling or Cancelling a Clinic's Deletion](#us-ops-23-scheduling-or-cancelling-a-clinics-deletion)
    - [US-OPS-24: Disabling a Clinic's Custom Domain](#us-ops-24-disabling-a-clinics-custom-domain)
    - [US-OPS-25: Recording a Restore Drill](#us-ops-25-recording-a-restore-drill)
    - [US-OPS-26: Seeing a Person's Clinics in Staff Search](#us-ops-26-seeing-a-persons-clinics-in-staff-search)
    - [US-OPS-27: Resetting a Shared Second Factor](#us-ops-27-resetting-a-shared-second-factor)
    - [US-OPS-28: Giving a Design-Partner Clinic the Dermatology Module](#us-ops-28-giving-a-design-partner-clinic-the-dermatology-module)
13. [Persona 11: System Automated Background Services](#13-persona-11-system-automated-background-services)
    - [US-SYS-01: Automated Message Delivery Queue (BullMQ)](#us-sys-01-automated-message-delivery-queue-bullmq)
    - [US-SYS-02: Appointment Status & Slot Invalidation Engine](#us-sys-02-appointment-status--slot-invalidation-engine)
    - [US-SYS-03: Marketing Campaign Throttling & Dispatch Engine](#us-sys-03-marketing-campaign-throttling--dispatch-engine)
    - [US-SYS-04: Immutable Audit Trail & Change Diff Recorder](#us-sys-04-immutable-audit-trail--change-diff-recorder)
    - [US-SYS-05: Security Defense & Credential Lockout Engine](#us-sys-05-security-defense--credential-lockout-engine)
    - [US-SYS-06: Clinic Status Enforcement](#us-sys-06-clinic-status-enforcement)
    - [US-SYS-07: Daily Trial Job](#us-sys-07-daily-trial-job)
    - [US-SYS-08: Usage Metering & Plan Limits](#us-sys-08-usage-metering--plan-limits)
    - [US-SYS-09: Hourly Subscription Billing Run](#us-sys-09-hourly-subscription-billing-run)
    - [US-SYS-10: Payment Gateway Callbacks](#us-sys-10-payment-gateway-callbacks)
    - [US-SYS-11: Row-Level Security Isolation](#us-sys-11-row-level-security-isolation)
    - [US-SYS-12: Production Logging](#us-sys-12-production-logging)
    - [US-SYS-13: Daily Tenant-Lifecycle Run](#us-sys-13-daily-tenant-lifecycle-run)
    - [US-SYS-14: Certificates on Demand for Clinic Addresses](#us-sys-14-certificates-on-demand-for-clinic-addresses)
14. [Cross-Role Collaborative Scenarios: End-to-End Walkthroughs](#14-cross-role-collaborative-scenarios-end-to-end-walkthroughs)
    - [Scenario A: A Patient's Emergency Visit](#scenario-a-a-patients-emergency-visit)
    - [Scenario B: A Clinic From First Visit to Paid Subscription](#scenario-b-a-clinic-from-first-visit-to-paid-subscription)
    - [Scenario C: A Clinic Leaves the Platform](#scenario-c-a-clinic-leaves-the-platform)
    - [Scenario D: A Doctor Working in Two Clinics](#scenario-d-a-doctor-working-in-two-clinics)

15. [Feature Updates 042–064: Readiness, Reception, Billing, Clinical Flow & E-Invoicing](#15-feature-updates-042-064-readiness-reception-billing-clinical-flow--e-invoicing)
    - [US-UPD-01: Backups That Restore and Deploys That Stop on Failure](#us-upd-01)
    - [US-UPD-02: Launch Blockers Closed — Hall-Screen Links, Webhooks, Payment Safety](#us-upd-02)
    - [US-UPD-03: Three-Decimal Currencies](#us-upd-03)
    - [US-UPD-04: Early Arrival, Undo No-Show and Bulk Reschedule](#us-upd-04)
    - [US-UPD-05: Staff Limited to Their Branches](#us-upd-05)
    - [US-UPD-06: Registration Polish](#us-upd-06)
    - [US-UPD-07: Setup Readiness, Reception Money, Prescriptions](#us-upd-07)
    - [US-UPD-08: The Doctor's Visit Flow — Services Linked to a Diagnosis](#us-upd-08)
    - [US-UPD-09: Sending the Bill to the Desk — Insurance or Cash](#us-upd-09)
    - [US-UPD-10: Follow-Up Policy](#us-upd-10)
    - [US-UPD-11: Treatment Sessions](#us-upd-11)
    - [US-UPD-12: Pricing Agreement for a Plan](#us-upd-12)
    - [US-UPD-13: Approval of Additional Cost](#us-upd-13)
    - [US-UPD-14: A Doctor Reopens Their Own Visit](#us-upd-14)
    - [US-UPD-15: Desk Bill Alerts](#us-upd-15)
    - [US-UPD-16: VAT Check at Issue](#us-upd-16)
    - [US-UPD-17: Reliable PDF Reports](#us-upd-17)
    - [US-UPD-18: Clinic E-Invoicing (ZATCA Phase 1 and 2)](#us-upd-18)
    - [US-UPD-19: Compact Diagnosis and the Consultation Record](#us-upd-19)
    - [US-UPD-20: Paid Services Locked and Returns](#us-upd-20)
    - [US-UPD-21: Payment Receipt Ticket, Patient Statement and Cash Count](#us-upd-21)
    - [US-UPD-22: Visit Documents and Visit Summaries](#us-upd-22)
---

## 1. Introduction & Role Architecture

The Clinic Management System is a comprehensive, multi-role, bilingual healthcare platform designed to orchestrate clinical and operational workflows with medical rigor and high-speed responsiveness. Since v1.22 it runs as one service for many clinics, in three separate apps:

- **Clinic app** — used by each clinic's staff (the personas in sections 3–8 and 10).
- **Operator console** (`admin.<domain>`) — used only by the platform's own staff (section 12). Platform staff are not clinic users: they have their own accounts, sign-in and audit log, and the console never shows patient data.
- **Public site** (`<domain>`, Arabic at `/`, English at `/en/`) — used by visitors who have no account (section 11).

### System Roles & Permission Matrix Reference

The system enforces granular Role-Based Access Control (RBAC). Grants are resolved on every request and carry scope qualifiers (`all`, `own`, `summary`, `financial`). Since v1.23 every grant is also narrowed by the clinic's plan (a module that is not in the plan is hidden; records of a record module stay readable) and by the clinic's status (a suspended clinic is read-only).

| System Role | Slug | Primary Responsibilities | UI Scope & Access Gates |
| :--- | :--- | :--- | :--- |
| **Owner** | `owner` | Organization governance, legal entities, RBAC matrix, financial audits, emergency unlocks; the clinic's subscription and payment to the platform; who from the platform may help (Support access). | Unrestricted access to all clinic modules. Only role with `subscription:read/manage` and `support_access:read/manage`. Must sign in with two-step sign-in (authenticator). |
| **Admin** | `admin` | Daily clinic management, staff accounts and invitations, shifts, services, templates, marketing, audit logs. | Unrestricted branch access, user management, audit logs, price lists, communication settings, `plan:read` (Plan and usage). No subscription page. Must sign in with two-step sign-in. |
| **Doctor** | `doctor` | Clinical examinations, dental odontogram, periodontal charting, treatment plans, prescriptions. | Clinical records (`all` or `own`), treatment plans (`all`), own appointments, limited financial summary. Booked only when marked *Is Provider*. |
| **Assistant** | `assistant` | Chairside assistance, vital signs recording, symptoms/signs scribing, perio probing data entry. | Clinical read, intake write (`all`), symptoms/signs write (`all`), documents upload. No billing or plan write. |
| **Receptionist** | `receptionist`| Patient registration, scheduling, waitlist, check-in, vitals intake, follow-ups, POS billing. | Patients CRUD, appointments CRUD, intake write, invoices create, payments create, messages read/send. |
| **Accountant** | `accountant` | Ledger audit, complex billing, insurance receivables, payments, refunds, cash closings, finance reports. | Invoices CRUD, payments CRUD + refunds, insurance write, financial reports. No clinical records. |

### Platform Roles (Operator Console — Not Clinic Users)

Platform roles are fixed (there is no role editor). The console hides what a role lacks; the API decides. Every console request, even a read, is written to the immutable platform audit log.

| Platform Role | Slug | Primary Responsibilities | Main Limits |
| :--- | :--- | :--- | :--- |
| **Platform Owner** | `platform_owner` | Everything: plans and feature switches, the specialty registry, cancelling clinics, channel credentials, administrators and settings, full-access support sessions, lead erasure and export, the logging drill, billing and revenue. | None (the last platform owner cannot be removed or demoted). |
| **Support** | `platform_support` | Create clinics and edit their profiles, suspend / reactivate, verify channels, staff search and sign-in help, read-only support sessions, second-factor resets, trials, clinic specialties, leads, announcements, retry failed jobs. | Reads billing only; no plan editing, no cancel, no revenue; audit log limited to clinic entries and their own. |
| **Finance** | `platform_finance` | Change a clinic's plan, limit overrides, activate clinics, extend trials, suspend / reactivate, all billing actions (bank transfer, mark paid, void, resend, retry, refunds), revenue. | No support tools, no audit log, no plan or registry editing. |
| **Viewer** | `platform_viewer` | Reads the overview, clinics, health, plans, registry, leads, demand and billing. | Read-only. |

A **website visitor** has no account: they use the public site and its forms (section 11) until a self-service sign-up makes them the Owner of a new trial clinic.

---

## 2. Global System Workflows & State Machines

Every clinical and operational lifecycle is governed by a strict deterministic state machine:

### 1. Appointment Lifecycle
```
[Scheduled] ──────────► [Confirmed] ──────────► [Checked-In] ──────────► [In-Progress] ──────────► [Completed]
     │                       │                       │                       │
     ├───────────────────────┴───────────────────────┴───────────────────────┘
     ▼
[Cancelled] or [No-Show] (increments patient no-show counter)
*(Special transition: If encounter is cancelled, Appointment reverts from In-Progress back to Checked-In)*
```
*(v1.35 — payment before the waiting room)* When the clinic collects the consultation first (*Billing settings*, on by
default) and the visit's fee is above 0, a check-in stops at the desk:
```
[Scheduled] / [Confirmed] ──(check-in, fee due)──► [Awaiting Payment] ──(paid per the clinic's rule, or let in with a reason)──► [Checked-In]
                                                         │
                                                         └──► [Cancelled] or [No-Show]
```

### 2. Clinical Encounter (Visit) Lifecycle
```
[In-Progress] ──────────► [Completed] (Locks clinical records, triggers billable procedure reconciliation)
     │
     ▼
[Cancelled] (Releases linked appointment back to Checked-In, restores tooth condition baseline)
```

### 3. Treatment Plan Lifecycle
```
[Draft] ──────────► [Presented] ──────────► [Accepted] ──────────► [In Progress] ──────────► [Completed]
   │                      │                      │                       │
   └──────────────────────┴──────────────────────┴───────────────────────┴──► [Cancelled]
```

### 4. Billing & Invoice Lifecycle
```
[Draft] ──────────► [Issued] ──────────► [Partially Paid] ──────────► [Paid]
   │                   │                      │
   │                   ├──────────────────────┴────────────────► [Overdue]
   │                   │
   └───────────────────┴──► [Cancelled]
*(A credit note adjusts the issued charge. A payment-error reversal can reopen the balance.)*
```

### 5. Clinic (Tenant) Status Lifecycle *(v1.22–v1.30)*
```
[Trialing] ──────────► [Active] | [Past Due] | [Suspended] | [Cancelled]
[Active]   ◄─────────► [Past Due]
[Active] / [Past Due] ──────────► [Suspended] ──(reactivate)──► [Active]
Any status ──(cancel)──► [Cancelled] ──(reactivate, platform owner only)──► [Active]
[Cancelled] ──(deletion scheduled by the platform owner, confirmed by an Owner, run by the daily job)──► [Deleted]   (terminal)
```
- **Trial end** (daily job): *Trialing → Past Due* (cause `trial_ended`), then 7 days later *→ Suspended* (cause `trial_ended`). Extending the trial returns the clinic to *Trialing*.
- **Failed subscription payment** (billing run): *Active → Past Due* (cause `payment_failed`), then after the 14-day grace *→ Suspended* (cause `payment_failed`). Paying the open invoice returns the clinic to *Active*.
- **Operator suspension** (cause `operator`) is lifted only by *Reactivate* in the console — never by a payment.
- **Deletion** *(v1.30)*: only a cancelled clinic, after the retention period (90 days after cancellation — placeholder). A platform owner schedules it, an Owner must confirm it, and reactivating the clinic cancels it (US-OPS-23, US-OWN-15, US-SYS-13).
- **What each status allows:** *Trialing / Active / Past Due* — everything. *Suspended* — everyone can sign in, read and export; no changes, no patient messages. *Cancelled* — only Owners can sign in, read-only. *Deleted* (terminal) — nothing: no sign-in, link, address or job reaches the clinic; only a *Deleted clinic* record and its audit history remain.

### 6. Subscription Lifecycle *(v1.27)*
```
[Incomplete] ──(first payment confirmed by the gateway)──► [Active]
[Active] ──(a charge fails, or a bank-transfer invoice passes its due date)──► [Past Due]
[Past Due] ──(paid)──► [Active]
[Past Due] ──(14-day grace ends unpaid)──► [Unpaid]
[Unpaid] ──(paid)──► [Active]
[Active] ──(period end after a cancellation)──► [Canceled]
[Past Due] / [Unpaid] ──(an operator ends it)──► [Canceled]
*(The clinic follows: Active ↔ active, Past Due ↔ past_due, Unpaid ↔ suspended, Canceled ↔ cancelled)*
```

### 7. Platform Invoice Lifecycle *(v1.27)*
```
[Draft] ──────────► [Issued] ──────────► [Paid]
   │                   │
   └───────────────────┴──► [Void]   (only while never shared: a draft, or issued but not yet cleared / reported)
*(A shared invoice is never voided or changed: a refund or correction is a credit note, PCN-YYYY-NNNNN)*
```

---

## 3. Persona 1: Receptionist / Front Desk Staff

**Role Slug:** `receptionist`  
**Primary Mission:** Ensure frictionless patient arrival, schedule optimization, front-desk triage intake, immediate co-pay collection, and courteous patient messaging.

---

### US-REC-01: Quick & Comprehensive Patient Registration
- **User Story:**
  > *As a Receptionist, I want to register a new patient with their contact, demographic, emergency, and medical alert data so that they have an active clinic medical record ready for booking and care.*
- **Permissions Required:** `patients:create` (**Register and check in** also needs `appointments:create`; recording the file type needs `patients:update`)
- **UI Route:** `/patients/new` or quick-action modal in `/appointments`
- **How to Do the Job (Step-by-Step):**
  1. Click **Patients** in the left sidebar, then click **Add Patient**. The *Register New Patient* page opens.
     - From the booking dialog: search for the patient, then click **New patient** — a short form, *Register a new patient* (first name, last name, phone, date of birth, gender), saved with **Register patient**.
  2. Enter primary identification details exactly as written on the patient's documents — names are never translated or transliterated *(v1.33)*:
     - **First Name**, *Second name* and **Last Name** in English, as on the passport.
     - *First name (Arabic)*, *Middle name (Arabic)* and *Last name (Arabic)*, as on the national ID (optional). Each screen shows the name in the reader's language when it is filled, the other one otherwise.
     - **Phone** (automatically normalized to E.164 based on clinic country code, e.g., `+20 10...` or `+966 5...`).
     - **Date of Birth** or **Age** (calculates age in real-time). *(v1.46)* The calendar offers no day after today; a later date typed by hand is refused under the field (*Date of birth cannot be after today*) before anything is sent. "Today" is the clinic's own day, so a newborn registered just after midnight is accepted.
     - **Gender** (`male`, `female`) — *(v1.46)* each button shows a man or woman figure beside its word, and until a photo is added the *Photo* box shows the same figure (the hub header, the searches and the pre-visit card too). In the booking dialog's short form the gender is marked required, and clicking the chosen button again keeps it.
     - *ID number* and *ID type* — *National ID*, *Iqama*, *Passport* or *Border number* (both optional at registration; an insurance file needs them, see step 6).
  3. Enter medical risk flags:
     - **Allergies** (e.g., *Penicillin*, *Latex*, *NSAIDs*) — *(v1.51)* or, when the patient says they have none, tick **No known allergies** (it cannot go with allergies on the list; clearing the list later makes it *not recorded* again). Prescriptions warn while nobody has asked.
     - **Chronic Conditions** (e.g., *Hypertension*, *Type 2 Diabetes*).
     - **Current Medications**.
     - *(v1.51)* For a female patient, **Pregnant** or **Breastfeeding** with the day it was recorded (today by default, never later) and, when pregnant, the expected due date. The prescription checks use it; a pregnancy recorded more than 42 weeks ago is ignored and the doctor is asked to confirm it.
  4. Select **Marketing & Communication Consent**:
     - Service notices (Appointment reminders via WhatsApp/SMS): Enabled by default.
     - Marketing opt-in: Explicit checkbox with recorded source (`in_person`, `phone`, `written_form`).
  5. Click **Register Patient** — or, when the patient is to be seen now, **Register and check in** (beside **Register and book**, for users who may book appointments): the patient is saved and their page opens the walk-in check-in for them (US-REC-04).
  6. For an insured patient, open *File type and insurance* (the *File type* chip on the patient file, or the button on *Edit patient*) and choose *Insurance*. An insurance file needs the patient's *ID number* and *ID type*: when the patient has none, the dialog asks for both and saving stores them on the patient together with the coverage. A *Cash* or *Discount* file needs no ID.
- **Expected Outcome & System Side Effects:**
  - Patient record created with a sequential Medical Record Number (e.g., `PAT-001042`).
  - Search indexes updated; instant availability for booking.
  - Audit log records `patients:create`; an ID saved from the coverage dialog is recorded in the patient's history as a patient update.
  - An insurance coverage without the patient's ID number and type is refused with a message asking for the ID.

---

### US-REC-02: Duplicate Patient Detection & Resolution
- **User Story:**
  > *As a Receptionist, I want the system to warn me when a patient with the same phone number and the same name already exists so that I avoid creating fragmented medical records.*
- **Permissions Required:** `patients:read`, `patients:create` (**Book for this patient** also needs `appointments:create`)
- **UI Route:** `/patients/new` (and the booking dialog's *Register a new patient*)
- **How to Do the Job (Step-by-Step):**
  1. On *Register New Patient*, type the **First Name**, **Last Name** and **Phone**. Half a second after you stop typing, the system looks for a patient of the clinic with the same phone **and** the same first and last name (capital letters do not matter). The national ID and the e-mail are not part of this check.
  2. Phones are compared in one international form (E.164): a number typed without a country code takes the branch country's code, so `0501234567` and `+966501234567` are the same number in a Saudi branch.
  3. When there is a match, a warning appears at the top of the form: *Possible duplicate patients found:*, with one line per match — name, file number and phone. An inactive or deceased patient also shows its status.
  4. Click the name to open that patient's file in a new tab and check whether it is the same person.
  5. Same person: click **Book for this patient** on that line. The booking dialog opens for the existing patient; nothing new is registered.
  6. Different person: the warning never blocks — finish the form and click **Register Patient**.
  7. In the booking dialog's short form (*Register a new patient*), the same warning offers **Use this patient** instead: it picks the existing patient for the booking.

---

### US-REC-03: Appointment Booking & Slot Availability Search
- **User Story:**
  > *As a Receptionist, I want to view provider schedules, find available time slots, and schedule an appointment so that the patient is guaranteed a chair and doctor without double-booking.*
- **Permissions Required:** `appointments:create`, `appointments:read`
- **UI Route:** `/appointments`
- **How to Do the Job (Step-by-Step):**
  1. Open **Dashboard** from the sidebar, then the **Appointments** tab (2026-10-19: Dashboard, Appointments, Waitlist, Follow-ups and Visits are one place — tabs across the top). Select **Calendar View** (Day or Week) or **List View**.
  2. Select the target **Date**, **Doctor**, and **Operatory Room**.
     - Only staff marked **Is Provider** appear in the doctor list. If no doctor can be booked yet, the dialog says so; an Owner or Admin sees an **Open Users** link to switch it on (Users → **Edit roles**, see US-ADM-01).
  3. Click on any free time slot or click **+ New Appointment**.
  4. Search and pick the **Patient** by name, phone, or MRN.
  5. Choose the **Service / Reason for Visit** (e.g., *Consultation*, *Root Canal Treatment*, *Scaling*).
     - The duration automatically adjusts according to the selected service (e.g., 30 mins, 60 mins).
  6. Confirm the **Start Time** and **End Time**.
  7. Optional: Enter visit notes or booking source (e.g., *Phone call*, *Walk-in*, *Website*).
  8. Click **Confirm Booking**.
- **Expected Outcome & System Side Effects:**
  - Appointment is persisted in status `Scheduled`.
  - Redis cache for provider slot availability is invalidated.
  - Automated WhatsApp confirmation job is pushed to the BullMQ queue for immediate dispatch.
  - Advisory locks prevent simultaneous booking collisions.

---

### US-REC-04: Patient Arrival, Check-In & Queue Management
- **User Story:**
  > *As a Receptionist, I want to mark arriving patients as checked-in so that clinical staff are immediately notified in the operatory that the patient is waiting.*
- **Permissions Required:** `appointments:update` (**Check in and pay** and **Take payment** also need `invoices:create` and `payments:create`; **Walk-in** needs `appointments:create`)
- **UI Route:** `/today` (Dashboard → **Appointments** tab, *Today* view), the dashboard's *Waiting room*, or `/appointments`
- **How to Do the Job (Step-by-Step):**
  1. Open **Dashboard** → **Appointments** tab and switch to the **Today** board (`/today`), or use the calendar.
  2. Locate the patient in the **Scheduled** column.
  3. Verify patient arrival at the front desk.
  4. Click the **Check-In** button on the appointment card.
  5. The card immediately moves to the **Checked-In** column with an arrival timestamp badge (*v1.35*: while the consultation is due, to **At the desk — awaiting payment** instead — step 6).
  6. **Collecting the consultation at check-in** *(v1.33, owner decision D4)*: when the visit's consultation fee (new consultation or follow-up, at the doctor's fee) is above 0, a booked patient's card offers **Check in and pay** beside **Check in**. Click it: the patient is checked in, the consultation invoice is prepared and the payment dialog opens — review the invoice, then **Issue and save payment** issues it and records the payment. The amount proposed is the patient's whole share and can be lowered — the patient may pay part now and the rest later. An insured patient pays their copay; the insurer's share stays on the invoice for the insurer.
     - Closing the dialog without paying leaves the patient checked in: the card shows a *Draft* chip and **Take payment**.
     - A free follow-up (fee 0) shows only **Check in** — there is nothing to collect.
     - **Payment before the waiting room** *(v1.35, owner decisions 2026-10-23)*: when the clinic collects the consultation first (*Billing settings → Payment before the waiting room*, on by default — US-ADM-04) and the fee is above 0, **Check in** puts the patient under **At the desk — awaiting payment** (the message says *… is checked in — awaiting payment*), not *Waiting*. That card shows the minutes since arrival, the check-in invoice's chip, **Take payment** (the payment dialog on the check-in invoice, prepared when there is none), **Let in without payment** and **No-show** — never **Check in** again. Once the patient's whole share is paid (or any payment, when the owner chose *Any payment*) the card moves to *Waiting* by itself when you close the dialog, and the doctor can start the visit. A part payment under *Full patient share* keeps the patient at the desk with *Part paid*. **Check in and pay** does all of it in one flow; a check-in invoice paid before the patient arrived sends them straight to *Waiting*.
     - **Let in without payment**: type why (required, 3–300 characters — e.g. the card machine is down) and click **Let in**: the patient goes to *Waiting* and the reason is kept on the appointment and in the audit log. Anyone who may check patients in may do it; the doctor may for their own patients.
     - A colleague without the invoice and payment grants checks patients in the same way; the patient then waits at the desk for someone who can take the payment, or to be let in. The appointment dialog (calendar → the appointment) offers the same **Take payment** and **Let in without payment**.
  7. For a walk-in patient with no appointment: click **Walk-in** in the *Waiting room* header on the dashboard (today only) and find the patient — or open the patient page and click **Walk-in check-in**; a new patient is registered with **Register and check in** (US-REC-01), which opens the same dialog. Pick the provider (with several doctors none is pre-selected, so the patient never goes to the wrong one by default); the dialog shows *Consultation fee: {amount}* for that doctor. Keep *Take the consultation fee now* ticked and click **Check in** — the patient is booked at the clinic's current time with that provider, checked in, and the payment dialog opens — at any hour, also after the clinic's or the doctor's working time, on a holiday or a day off (*v1.37*, owner 2026-10-23: a walk-in is never refused for want of a free slot; a booking already in that time is only a warning) (the doctor list shows only *Is Provider* staff; an empty list explains why). *(v1.35)* While the clinic collects before the waiting room, the box is ticked and cannot be cleared; closing the payment dialog leaves the patient at the desk (*Awaiting payment*).
  8. **A patient who returns the next day** (owner decision D5): in the *Waiting room*, use **Previous day** (or the date field) to find yesterday's visit, then book the patient today with the same doctor. The visit counts as a **follow-up** (a completed consultation with that doctor within the clinic's follow-up window), whose fee is 0 by default — so **Check in and pay** is not offered and nothing is charged twice.
  9. **The waiting room as a table** *(v1.40, feature 041)*: the dashboard's *Waiting room* opens as a table of today's arrivals, ordered by **ticket** — every arrival gets the next number of the branch's day (1, 2, 3…, from 1 again each morning; also a patient still paying at the desk, a walk-in, or one the doctor takes straight into the chair), and keeps it all day. Columns: *Ticket*, *Actions* (icon buttons — their names show on hover and keyboard focus — *Call patient*, *Open visit* (v1.49: one button — start, resume or open; *Close visit* on a doctor's row in the chair), *Take payment* / *Receipt*, *Patient file*, and **More actions** for the rest: record intake, let in without payment, no-show, book follow-up…), *File no.*, *Patient* (with alert icons; the name opens the pre-visit panel), *Doctor / room*, *Visit* (new / follow-up / emergency), *Arrived* (date and time), *Waiting* (minutes, or *In chair n min*), *Status* (with *Called 10:42 ×2*), *Payment* (Paid / Part paid / To pay / Draft), *Checked in by* (name · employee number) and, for those who may read payments, *Fee taken by* (who recorded the fee, *+n* lists every payment and refund with its amount, method, time and recorder). Filter chips show *All / At the desk / Waiting / In chair / Done* with counts (v1.49: a doctor's table opens on *Open* beside *Closed visits (n)* and *All*). *Not arrived* and *No-show / Cancelled* stay as cards below. **Table / Cards** switches back to the cards (remembered for you). On another day the table has no actions.
  - **The doctor's list** *(v1.66, feature 067)*: a doctor sees their own patients as a simple list instead of the table, with tabs **Waiting**, **In chair** and **Done** (each with its count). Every row shows the ticket, the name (opens the pre-visit panel), file number, alerts, new / follow-up, and how long the patient has waited, plus **one main button** for the next step: **Call** (if not called yet, for a doctor who may call), then **Start visit**; **Continue visit** in the chair; **Open visit** when done. A patient still paying at the desk shows *At the desk — paying*. Everything else is under **More actions**.
  - **Already checked in** *(v1.66, feature 067)*: checking in a patient who is already checked in today, by walk-in or by checking in their booking, first shows *Already checked in*: the earlier ticket, doctor, status, arrival time and who checked them in. **Keep the existing check-in** (the default) stops here; **Check in again** makes the second check-in, for example when the patient also sees another doctor today. On the doctor's list a patient with two open check-ins is marked *Checked in twice*.
  10. **Calling the next patient** *(v1.40)*: click **Call patient** on a waiting row (or card). The row shows *Called 10:42* (×2 after a second call); the patient stays *Waiting* — calling never starts the visit. With the branch's call mode on *sound* or *screen* (US-ADM-03), every other open waiting room chimes, and the waiting-hall screen shows the ticket (US-REC-12).
- **Expected Outcome & System Side Effects:**
  - Appointment transitions: `Scheduled` -> `Checked-In` (or `Confirmed` -> `Checked-In`); *v1.35* — while the consultation is due, `Scheduled` / `Confirmed` -> `Awaiting Payment` -> `Checked-In` (paid per the clinic's rule, or let in with a reason). A visit cannot start from *Awaiting Payment*.
  - System logs `checked_in_at` timestamp (the arrival — kept when the patient moves on from the desk).
  - *v1.35*: the payment that admits the patient is recorded in the audit log as an appointment update naming the check-in invoice; *Let in without payment* as an appointment update with its reason. The dashboard's figures count *Awaiting payment* apart from *Waiting*.
  - The patient appears in the dashboard's **Waiting room** (patients in the clinic today) and in the Doctor's and Assistant's queue.
  - A check-in invoice belongs to the appointment and its doctor (it counts in that doctor's income); an appointment has at most one, and asking again returns the same one. Cancelling the appointment or marking it *No-show* leaves a paid check-in invoice as it is — money goes back only through a refund and a credit note (US-ACC-04).
  - A user who may check in but not invoice or take payments sees only **Check in**, and the walk-in check-in works without payment. Another day of the *Waiting room* offers neither **Check in and pay** nor **Walk-in**.

---

### US-REC-05: Front-Desk Vital Signs Intake
- **User Story:**
  > *As a Receptionist, I want to record the patient's vital signs and body measures while they wait so that the doctor receives a pre-triaged patient.*
- **Permissions Required:** `encounters:record_intake` (with `appointments:read`)
- **UI Route:** `/appointments` or `/today` → open the appointment → **Intake** section → **Record intake**
- **How to Do the Job (Step-by-Step):**
  1. Open today's appointment (scheduled, confirmed or checked in, or with its visit in progress) from the calendar or the Today board. The appointment dialog has an **Intake** section — the front desk's way to the intake.
  2. Click **Record intake** (or **Edit intake** when one is already saved).
  3. Fill in any of the nine values:
     - **Blood pressure** — systolic / diastolic (e.g., `120 / 80 mmHg`).
     - **Pulse** (e.g., `72 bpm`), **Respiratory rate**, **Temperature** (e.g., `37.0 °C`), **Oxygen saturation**.
     - **Blood sugar**, marked *Fasting* or *Random*.
     - **Weight (kg)** and **Height (cm)** — the **Body-mass index** is calculated live as you type.
     - Optionally a short **Note**. Allergies, chronic conditions and medications stay in the patient file: the **Patient file** link opens it in a new tab.
  4. Click **Save Changes** (pressing Enter in a value field also saves).
- **Expected Outcome & System Side Effects:**
  - The intake is saved on the appointment; when the visit starts, the visit page reads the same intake (patient strip and *Diagnosis* (v1.49)), and the visit's **Summary** lists it.
  - Each value is checked against its allowed range (shown under the field), the diastolic must be lower than the systolic, and at least one value or a note is needed.
  - The chief complaint is not part of the intake: the doctor writes it in the visit's **Diagnosis** section (v1.49) (US-DOC-03).

---

### US-REC-06: Waitlist Management & Conversion
- **User Story:**
  > *As a Receptionist, I want to maintain a patient waitlist and convert waitlisted entries into booked appointments when cancellations occur.*
- **Permissions Required:** `appointments:create` (add), `appointments:update` (mark; **Book** needs both), `appointments:delete` (remove)
- **UI Route:** `/waitlist`
- **How to Do the Job (Step-by-Step):**
  1. Open **Dashboard** → **Waitlist** tab (or the *Appointment waitlist (n)* link on the dashboard's *Waiting room*).
  2. Click **Add to waitlist** when a patient asks for a time that is not free. (The booking dialog also offers **Add to waitlist**, with the patient, doctor and date already filled in.)
  3. Fill in the dialog:
     - The patient: type a name, phone or ID, click **Search**, then pick the patient.
     - **Provider**: *Any provider* or one doctor.
     - **Preferred date** (optional).
     - **Preferred time**: *Morning*, *Afternoon*, *Evening* or *Any time*.
     - **Notes** (optional).
  4. Click **Save Changes**.
  5. Work the list. The status filter shows *All*, *Waiting*, *Contacted*, *Booked* or *Expired*. Each row has its actions:
     - **Mark contacted** — after you call the patient.
     - **Book** (on a *Waiting* or *Contacted* row) — the booking dialog opens with the patient, doctor and preferred date filled in; pick a time and save.
     - **Mark booked** — when the patient was booked another way.
     - **Back to waiting** — on a *Contacted* or *Expired* row.
     - The bin icon — removes the entry after a confirmation.
- **Expected Outcome & System Side Effects:**
  - Waitlist entry transitions from `Waiting` -> `Contacted` -> `Booked`.
  - Booking with **Book** marks the entry *Booked* in the same step; the row shows the appointment number, date and time.
  - An entry whose preferred date has passed becomes *Expired*.
  - Empty clinic chair utilization is maximized.

---

### US-REC-07: Appointment Cancellation & No-Show Tracking
- **User Story:**
  > *As a Receptionist, I want to record cancellations with a reason or mark no-shows so that clinic utilization and patient reliability metrics remain accurate.*
- **Permissions Required:** `appointments:delete` (cancel), `appointments:update` (**No-show**, **Re-book**; re-booking a past appointment also needs `appointments:create`)
- **UI Route:** `/appointments` or `/today`
- **How to Do the Job (Step-by-Step):**
  1. **Cancel:** open the appointment from the calendar, the list or the Today board. In the appointment dialog, click **Cancel appointment** (offered while it is *Scheduled* or *Confirmed*).
  2. Type the **Cancellation reason** — free text, required.
  3. Click **Cancel appointment** again to confirm (**Cancel** goes back without cancelling).
  4. **No-show:** when the patient did not come, click **No-show** — one click on the patient's card on the Today board, or in the appointment dialog (offered while it is *Scheduled*, *Confirmed* or *Checked in*).
  5. To book a cancelled or no-show appointment again, open it and click **Re-book**: if its time is still ahead it goes back to *Scheduled*; if its time has passed, the booking dialog opens with the same patient, doctor and service at the doctor's next free time.
- **Expected Outcome & System Side Effects:**
  - Status changes to `Cancelled` or `No-Show`. A cancellation saves the reason (shown in the appointment dialog) and the user who cancelled.
  - Each no-show adds 1 to the patient's no-show count. From 3 no-shows, the patient shows a *Repeated no-shows* warning — in the appointment dialog, on the calendar, in the booking dialog, in the patient search, on the patient file and as an icon on the Today card.
  - The calendar slot is immediately freed and cached availability updates.

---

### US-REC-08: Follow-Up & Recall Scheduling
- **User Story:**
  > *As a Receptionist, I want to review the clinical follow-up recall list and contact patients due for follow-ups to secure their return appointments.*
- **Permissions Required:** `follow_ups:read`, `appointments:create`
- **UI Route:** `/follow-ups`
- **How to Do the Job (Step-by-Step):**
  1. Open **Dashboard** → **Follow-ups** tab.
  2. Filter by **Due Date Range** (e.g., *Due This Week*, *Overdue*), **Doctor**, or **Reason** (e.g., *Suture Removal*, *Prosthetic Delivery*, *Periodontal Re-evaluation*).
  3. Click **Call / Message Patient**.
  4. Upon reaching the patient, click **Book Follow-up**.
  5. Select the doctor and available slot; confirm booking.
- **Expected Outcome & System Side Effects:**
  - Follow-up item links to the new appointment and clears from the pending recall list.

---

### US-REC-09: Front-Desk Invoice Creation & Payment Collection
- **User Story:**
  > *As a Receptionist, I want to generate an invoice for completed procedures and collect payment immediately so that the patient leaves with a zero balance and an official receipt.*
- **Permissions Required:** `invoices:create`, `payments:create` (a discount also needs `invoices:discount`)
- **UI Route:** `/billing/invoices` or `/today` -> **Checkout**
- **How to Do the Job (Step-by-Step):**
  1. On the **Today's Board** or Patient Profile, click **Checkout / Bill Patient** for a patient whose visit is `Completed`.
  2. In the invoice generation view:
     - Review procedures pulled from the doctor's completed encounter.
     - Review item pricing, tax, and applicable clinic discounts.
  3. Click **Issue Invoice** (Transitions from `Draft` -> `Issued`).
  4. Click **Record Payment**:
     - Enter amount paid (filled with the balance due).
     - Select the **Method**: *Cash*, *Card*, *Bank transfer* or *Other*.
     - Enter the **Reference number** if paying via POS terminal.
  5. Click **Save payment**.
  6. On the confirmation, open **Receipt** → **Print**, **Save PDF** or **Save to documents**. The receipt is not sent to the patient by the system (US-PAT-04).
  - **Shortcut (2026-10-22, tester's notes N9/N18)**: when the doctor completes a visit, its card in the dashboard's *Waiting room* (and the Today board) shows **Take payment** on the visit's draft. The dialog lists the invoice's lines, total, doctor and warnings; **Issue and save payment** issues the invoice and records the payment (cash, full amount pre-filled) — two clicks. A zero total is issued as paid with nothing due. The **Invoices** list offers the same per row: **Take payment** on a draft, **Record payment** on an open invoice with a balance.
  - **Paying at check-in** *(v1.33, owner decision D4)*: the consultation is usually collected when the patient arrives, with **Check in and pay** on the card (US-REC-04). The card then shows the check-in invoice's state as a chip — *Paid*, *Part paid*, *To pay* (issued, nothing paid yet) or *Draft* — and offers **Take payment** while it is a draft or the patient still owes part of it. When the doctor completes the visit the consultation is not billed again: only the procedures go on the visit's own invoice, and nothing is prepared when there is nothing else to bill. The check-in invoice counts in the appointment's doctor's income. The patient file's *Billing* tab → **Create invoice** still makes an invoice of no visit and no doctor — only for charges outside a visit. *(v1.35)* Where the clinic collects before the waiting room (US-ADM-04), the patient waits at the desk (*Awaiting payment*) until the check-in invoice is paid per the clinic's rule — or is let in without payment with a reason (US-REC-04).
  - **Discount** *(v1.33, owner decision D2)*: in the payment dialog of a draft, the *Discount* field (amount or percent, then **Apply discount**) appears only to users whose role holds *Invoices — Discount* — the Owner, Admin and Accountant by default; a Receptionist only when the clinic grants it in **Roles** (US-OWN-02). The discount must stay within the clinic's *Maximum discount per invoice (%)* (US-ADM-04) unless you are the Owner or an Admin; a larger one is refused with a message naming the maximum. Discounts the doctor recorded on the visit's procedures are kept on the invoice either way.
  - **A bill sent while the visit is open** *(v1.50)*: when the doctor presses *Send cash bill* / *Send insurance bill*, the patient's card and row read **Bill sent — Draft** with **Open invoice** and **Take payment** (the draft is reviewed and issued in the payment dialog) — collect it while the patient is still with the doctor or on the way out; the visit stays open until the doctor closes it. On a draft, **Bill as** switches between the patient's coverage and cash (the shares are worked out again; recorded in the audit log); an issued invoice keeps its route. A service the doctor adds after the bill was paid arrives as a separate, smaller bill. Every payment table names who received each payment (*Received by*).
- **Expected Outcome & System Side Effects:**
  - Invoice transitions: `Issued` -> `Paid` (or `Partially Paid`).
  - Patient outstanding balance decrements accordingly.
  - The payment is recorded with the receptionist as *Received by*, and shows in **Billing → Payments**, the Cash summary and the receptionist's **My collections** (US-REC-13). There is no cashier shift or drawer (US-ACC-03).

---

### US-REC-10: Patient Direct Messaging (WhatsApp / SMS)
- **User Story:**
  > *As a Receptionist, I want to send custom or template-based messages to patients via WhatsApp or SMS to deliver instructions or appointment reminders.*
- **Permissions Required:** `messages:send`, `messages:read`
- **UI Route:** `/patients/:id` (Patient Hub -> Messages Tab) or `/messages`
- **How to Do the Job (Step-by-Step):**
  1. Open the **Patient Hub** and switch to the **Messages** tab.
  2. Click **+ Send Message**.
  3. Select channel: **WhatsApp** or **SMS**.
  4. Select a pre-approved template (e.g., *Directions to Clinic*, *Pre-Op Instructions*, *Custom Notice*).
  5. Verify dynamic merge tags (e.g., `{{patient_name}}`, `{{appointment_time}}`).
  6. Click **Send Message**.
- **Expected Outcome & System Side Effects:**
  - Message queued in BullMQ and dispatched through Meta Cloud API or SMS gateway.
  - Message log shows status progression: `Queued` -> `Sent` -> `Delivered` -> `Read`.

---

### US-REC-11: Front-Desk Workspace — Dashboard Tabs, Waiting Room & Appointment Waitlist
- **User Story:**
  > *As a Receptionist, I want my day's screens in one place, with the two "waiting" lists clearly told apart, so that I never confuse patients sitting in the clinic with patients waiting for a free slot.*
- **Permissions Required:** none for the Dashboard itself; each tab needs its own grant — Appointments and Waitlist `appointments:read`, Follow-ups `follow_ups:read`, Visits `encounters:read`
- **UI Route:** `/dashboard`, `/appointments` (and `/today`), `/waitlist`, `/follow-ups`, `/encounters`
- **How to Do the Job (Step-by-Step):**
  1. Click **Dashboard** in the sidebar. Tabs run across the top: **Dashboard · Appointments · Waitlist · Follow-ups · Visits**. Each tab keeps its own address and shows only when your role has its grant (a receptionist has no *Visits* tab).
  2. On the Dashboard, the **Waiting room** card lists the patients who are in the clinic today. Select its title to refresh the list. Its header also offers **Walk-in** on today (US-REC-04), and each card with a check-in invoice shows its payment chip (US-REC-09). *(v1.35)* Patients who arrived and still have to pay are listed under **At the desk — awaiting payment**, between *Not arrived* and *Waiting* (the group shows only while someone is in it), with **Take payment** and **Let in without payment** on their cards.
  3. Under it, the **Appointment waitlist (n)** link shows how many patients are waiting for a slot and opens the **Waitlist** tab (US-REC-06).
  4. To look at another day (e.g. a patient who came yesterday and returns today), use **Previous day** / the date field / **Next day** in the *Waiting room* header; **Today** brings today back. Another day is for looking up only — its cards open the pre-visit panel, the visit, the invoice or the patient file, but offer no check-in, intake, visit start or payment. The day's figures above stay on today (2026-10-22, tester's notes N11/N19).
  5. From any page, the **Waiting room** button in the top bar opens *Today's waiting room*, with **Open the Today board**.
- **Expected Outcome & System Side Effects:**
  - *Waiting room* (Arabic «قائمة الانتظار» since v1.46, the clinic's wording of 2026-10-27) always means patients in the building; *Appointment waitlist* («قائمة انتظار الحجز», server messages included) always means patients waiting for an appointment.
  - The sidebar shows a single *Dashboard* entry, which stays highlighted on every workspace tab.

---

### US-REC-12: The Waiting-Hall Screen
- **User Story:**
  > *As a receptionist in a bigger clinic, I want a screen in the waiting hall that shows the ticket being called, its doctor and room, so that patients know when to go in without anyone shouting names.*
- **Permissions Required:** none on the TV *(v1.42)* — the screen opens with its **hall-screen link**, made by the Owner or an Admin (`branches:write`) in Branch settings; the branch's call mode set to *Table, sound and waiting-hall screen* (US-ADM-03)
- **UI Route:** `/waiting-display#key=…` (Branch settings → *Calling patients* → **Hall screens** → **Add screen**)
- **How to Do the Job (Step-by-Step):**
  1. The Owner or an Admin adds a screen in Branch settings (*Main hall*) and opens the link it shows on the TV's browser (or copies it there) — the link is shown only once. No one signs in on the TV.
  2. Press **Start** (browsers allow sound only after a click; the page also goes full screen).
  3. Leave it open: each time someone clicks **Call patient**, within seconds the screen shows the ticket number large with the doctor and room, moves the previous call to the list of the five before it, and chimes.
- **Expected Outcome & System Side Effects:**
  - The screen never shows a patient's name, file number or phone — only tickets, doctors and rooms. *(v1.42)* Its link opens nothing else: no patient file, no appointment list.
  - When the branch is not on the screen mode, the page says the waiting-hall screen is off and who can turn it on.
  - *(v1.42)* **Remove** in *Hall screens* stops that TV within seconds; it then says its link was removed.

---

### US-REC-13: Counting My Collections and Handing Over the Cash *(v1.48)*
- **User Story:**
  > *As a receptionist, I want to see only the money I took today and print a slip to hand it over, so that I can close my shift without seeing my colleagues' collections or the doctors' income.*
- **Permissions Required:** `payments:read` — the Receptionist's is *own* (a) since v1.48: her own payments and refunds in the lists; a patient's or an invoice's payments stay whole
- **UI Route:** `/billing/collections` (sidebar **Billing → My collections**)
- **How to Do the Job (Step-by-Step):**
  1. Click **My collections**. It opens on today and on the branch you are working in (the header's branch switcher changes it).
  2. Check **Cash to hand over** (cash received less cash refunded) and the totals **By payment method** against your drawer; the received tile also says how many invoices you collected on.
  3. Read the **Payments** and **Refunds** lists: each row has the time it was recorded, the payment number, the invoice (a link), the patient, the method and the amount. A payment saved today with an earlier payment date carries **Dated …** — it still counts today.
  4. Click **Print hand-over slip**. Count the cash with whoever receives it; both sign the slip (*Handed over by* / *Received by* — name, signature, time).
- **Expected Outcome & System Side Effects:**
  - The day is the day the payment was **recorded** in the clinic's time zone (a payment at 23:59 belongs to that day, one at 00:01 to the next); a back-dated payment date never moves a row out of it.
  - A refund counts in the collections of whoever recorded it, not the original payment's.
  - The receptionist's Billing section has two entries — **Invoices** and **My collections**. Provider income, insurer receivables, the payment list and the cash summary are not hers: the API refuses them (403) even if typed. *Check in and pay* and *Take payment* work as before.
  - Nothing is recorded in the audit log for reading it (as the cash summary). The Accountant opens any person's collections from the cash summary's **By receiver** card (US-ACC-06).

### US-REC-14: Handing Over Today's Prescription *(v1.51)*
- **User Story:**
  > *As a receptionist, I want to print or send the prescription the doctor issued today when the patient reaches the desk, so that the patient leaves with it without waiting for the doctor.*
- **Permissions Required:** `prescriptions:print` (the Receptionist's reaches only **issued** prescriptions of **today's** visits in her branches); sending also needs `messages:send`. Module `core.prescriptions`.
- **UI Route:** `/today` (the Today board, the waiting-room table and the appointment dialog)
- **How to Do the Job (Step-by-Step):**
  1. On the patient's card the chip **Prescription ready** shows once the doctor has issued a prescription in today's visit.
  2. Click **Print prescription** — the A5 print opens in the print dialog (the doctor's language choice; Latin generic names; a QR with the number and code).
  3. Or click **Send prescription**: the dialog shows each channel (WhatsApp, SMS, e-mail) with the patient's number or address and whether it can be used (consent, contact, set up), and the text as the patient will read it. Pick the channel and click **Send**.
- **Expected Outcome & System Side Effects:**
  - Print or send in 2 clicks from the board. The message carries the number, the drugs on one line (separated by " ؛ "), the verification code and the doctor's name — never an attachment or a link.
  - A prescription of yesterday's visit, a draft, a cancelled one or one of another branch is not reachable from the front desk (it is "not found").
  - The message appears in the patient's message history; the print and the send are in the audit log (the message is recorded without its text).
  - WhatsApp outside the 24-hour window needs the clinic's approved template (an owner step); until then send by SMS.

---

## 4. Persona 2: Dental Assistant / Chairside Nurse

**Role Slug:** `assistant`  
**Primary Mission:** Maintain operatory readiness, record chairside intake, act as a clinical scribe for symptoms and signs, enter keyboard-driven periodontal probe depths, and upload dental radiographs.

---

### US-AST-01: Operatory Preparation & Daily Queue Inspection
- **User Story:**
  > *As a Dental Assistant, I want to view my doctor's upcoming queue and operatory room schedule so that instruments, trays, and patient files are pre-loaded prior to seating.*
- **Permissions Required:** `encounters:read` (own; with `encounters:record_findings` it also lists the visits in progress at your branch), `patients:read`
- **UI Route:** `/encounters` (Dashboard → **Visits** tab), `/patients/:id`
- **How to Do the Job (Step-by-Step):**
  1. Open **Dashboard** → **Visits** tab and press the **Today** and **In progress** chips: the visits under way at your branch, every doctor's.
  2. Click a row to open the visit. The patient strip shows **Clinical alerts** (*Allergies*, *Chronic conditions*, *Current medications*) and the **Intake**.
  3. Open the visit's **Services** and **Treatment plan** sections to see what the doctor is doing, and prepare the tray.
  4. To prepare for a patient not yet seated: find them with the header search box. The patient file's header shows the same alert chips, and its **Appointments** tab lists their booked appointments.
- **Expected Outcome & System Side Effects:**
  - The **Appointments** tab and the **Today** board list only appointments booked with you as the provider (§20 note (a)). An assistant who is not a provider sees them empty, so the doctor's upcoming list is not shown there.
  - The visits list filters by status and dates only — it has no doctor or room filter.

---

### US-AST-02: Chairside Clinical Intake Recording
- **User Story:**
  > *As a Dental Assistant, I want to measure and record the patient's chairside vital signs directly in the active encounter.*
- **Permissions Required:** `encounters:record_intake`
- **UI Route:** `/encounters/:id?panel=diagnosis` (the visit's **Diagnosis** button; v1.49 — `?panel=complaint` still opens it)
- **How to Do the Job (Step-by-Step):**
  1. Open the active encounter for the seated patient and click the **Diagnosis** button (where an open visit starts).
  2. In the **Intake** card, click **Record intake** (or **Edit intake** when the front desk already recorded one — the visit reads the appointment's intake).
  3. Record current readings:
     - Blood pressure (systolic / diastolic), pulse, respiratory rate, temperature, oxygen saturation (SpO2).
     - Blood sugar (*Fasting* or *Random*), weight and height — the body-mass index is calculated as you type.
     - A short note if needed — **Suggestions** next to the note offers ready sentences (*fasting*, *measured after rest*…, US-ALL-11).
  4. Click **Save Changes**.
- **Expected Outcome & System Side Effects:**
  - Intake values update the active encounter record (one intake per visit, shared with its appointment).
  - A value outside the allowed range is refused with the range shown; the visit's **Summary** lists the intake as a row.

---

### US-AST-03: Chairside Scribing — Symptoms & Signs Documentation
- **User Story:**
  > *As a Dental Assistant, I want to record symptoms and clinical signs as dictated by the dentist during examination so that documentation is completed hands-free for the doctor.*
- **Permissions Required:** `encounters:record_findings`
- **UI Route:** `/encounters/:id?panel=findings` (the visit's **Diagnosis** button)
- **How to Do the Job (Step-by-Step):**
  1. During the doctor's oral examination, click the **Diagnosis** button on the visit page to open the findings section.
  2. In the **Symptoms** combobox, type the keywords called out by the doctor (e.g., *Spontaneous toothache*, *Sensitivity to cold*, *Masticatory pain*).
  3. In the **Clinical Signs** field, add findings (e.g., *Deep occlusal caries*, *Tenderness to percussion (TTP)*, *Gingival swelling*, *Tooth mobility*).
  4. Tag the specific tooth number (e.g., `16` FDI / `#3` Universal) if dictated by the doctor.
  5. Click **Add Finding**. *(v1.36)* A finding's description and notes have **Suggestions** for the usual wording (US-ALL-11).

---

### US-AST-04: Chairside Periodontal Chart Recording
- **User Story:**
  > *As a Dental Assistant, I want to use a high-speed, keyboard-driven probing grid to record 6-site probing depths and bleeding on probing called out by the doctor without touching the mouse.*
- **Permissions Required:** `perio_chart:write`
- **UI Route:** `/patients/:patientId/perio/:examId`
- **How to Do the Job (Step-by-Step):**
  1. Open the active Periodontal Exam page.
  2. Select the probing order preferred by the doctor:
     - *Standard*, *Bern*, or *Right-to-Left* (Maxillary Buccal -> Maxillary Lingual -> Mandibular Buccal -> Mandibular Lingual).
  3. Use the **PerioEntryGrid** with full keyboard navigation:
     - Type numbers `1` through `9` for pocket depths (mm).
     - Type `+` followed by a digit for depths `10` through `15` mm.
     - Press **B** or Space to toggle **Bleeding on Probing (BOP)**.
     - Press **S** for **Suppuration / Pus**.
     - Press **-** to indicate gingival recession / negative margin.
     - Press **Enter** or **Tab** to auto-advance to the next site (Distobuccal -> Midbuccal -> Mesiobuccal).
  4. Save is performed continuously per tooth, ensuring zero data loss during dictation.

---

### US-AST-05: Clinical Document & Radiograph Uploading
- **User Story:**
  > *As a Dental Assistant, I want to upload periapical, bitewing, or panoramic X-rays and photographs to the patient's record and link them to specific teeth.*
- **Permissions Required:** `documents:upload`
- **UI Route:** `/patients/:id` (Documents tab) or `/encounters/:id?panel=documents` (the visit's **Documents** button)
- **How to Do the Job (Step-by-Step):**
  1. In the visit (click the **Documents** button) or the patient hub, click **Upload Document / X-Ray**.
  2. Drag and drop the image file (JPEG, PNG, TIFF, PDF ≤ 25 MB).
  3. Select **Document Category**: *Periapical X-Ray*, *Panoramic (OPG)*, *CBCT*, *Intraoral Photo*, *Consent Form*.
  4. Tag **Specific Tooth / Teeth** (e.g., Tooth 46) so the X-ray is accessible directly from the odontogram tooth card.
  5. Enter a brief description (e.g., *Post-obturation periapical radiograph*).
  6. Click **Upload**.
- **Expected Outcome & System Side Effects:**
  - File stored securely in local encrypted storage (or S3 storage driver).
  - Thumbnail generated and attached to the patient timeline and tooth history card.
  - The visit's **Documents** button shows the new count.

### US-AST-06: Photographing Skin Lesions and Recording Observations
- *(v1.34 — dermatology clinics, beta)*
- **User Story:**
  > *As an assistant in a dermatology clinic, I want to photograph a lesion and record what the doctor sees, so that the lesion can be compared over time.*
- **Permissions Required:** `derm_chart:observe` (+ `documents:upload` for photographs)
- **UI Route:** `/patients/:id?tab=skin` or the visit's **Skin** button
- **How to Do the Job (Step-by-Step):**
  1. Open the **Skin** tab and select the lesion on the body map or in the list.
  2. Click **Add observation**: the date, the size in mm and the five ABCDE answers (asymmetry, irregular border, several colours, 6 mm or more, changing — *Yes / No / Not checked*), dermoscopy and a note.
  3. Click **Add photograph** and choose the picture (JPEG, PNG or TIFF). If the patient's photo consent is not recorded, tick *The patient agreed verbally…* (recorded with your name) or record the consent in the **Photo consent** card.
- **Expected Outcome & System Side Effects:**
  - Any one ABCDE *Yes*, or a size of 6 mm or more, marks the lesion with **Warning signs** on the map, in the list and in the hub header.
  - The photograph is stored as a patient document (*Photo*) linked to the lesion and the visit; it is not visible to reception or accounting.
  - An assistant cannot create, edit or resolve lesions, or record biopsies (the doctor does).

---

## 5. Persona 3: Doctor / Dentist / Clinical Provider

**Role Slug:** `doctor`  
**Primary Mission:** Deliver high-standard patient care, conduct comprehensive dental and periodontal diagnosis, formulate evidence-based treatment plans, execute procedures, and record medical encounters with full legal compliance.

---

### US-DOC-01: Reviewing the Patient Hub & Clinical Timeline
- **User Story:**
  > *As a Doctor, I want a unified clinical patient hub that displays past visits, medical alerts, existing restorations, and per-tooth history so that I have complete context before starting treatment.*
- **Permissions Required:** `patients:read`, `encounters:read`, `dental_chart:read`
- **UI Route:** `/patients/:id`
- **How to Do the Job (Step-by-Step):**
  1. Click the search box in the top bar (*Find a patient by name, number or phone*), type at least two characters of the name, file number or phone, and pick the patient (arrow keys and Enter also work). You can also open the patient from **Patients** or from an appointment.
  2. Check the header chips: **Allergies**, **Chronic conditions**, **Current medications** (and *Repeated no-shows*), the balance, the next appointment and, after a perio exam, its date, bleeding and stage.
  3. On the **Overview** tab, read the cards: *Clinical alerts*, *Open findings*, *Conditions by type*, *Latest intake*, *Active plans*, *Periodontal*, *Recent visits*, *Upcoming appointments*, *Recent documents* and *Billing*.
  4. Open the **Chart** tab: the odontogram shows missing teeth, conditions and existing work.
  5. Click a tooth (e.g. 36). The *Tooth 36* panel under the chart lists its **Conditions**, **Planned work**, **Procedure history** and **X-rays & photos**.
  6. Open the **Timeline** tab to see the patient's visits, plans, documents and exams in date order.
- **Expected Outcome & System Side Effects:**
  - There is no keyboard shortcut for the search — click the box.
  - Tabs and cards your role cannot read are hidden (e.g. *Billing* without `invoices:read`).

---

### US-DOC-02: Starting an Encounter (Scheduled vs. Walk-In)
- **User Story:**
  > *As a Doctor, I want to start a clinical encounter for a checked-in patient or initiate an emergency walk-in visit so that I can document treatment in real time.*
- **Permissions Required:** `encounters:create`, `encounters:update`
- **UI Route:** `/today` (Dashboard → **Appointments** tab, *Today* view) or `/patients/:id`
- **How to Do the Job (Step-by-Step):**
  1. On the **Today** board (`/today`) or your dashboard's waiting room, locate the patient under **Waiting** (your table opens on **Open** — at the desk, waiting, in chair — beside **Closed visits (n)** and **All**).
  2. Click **Open visit** (*v1.49*: one button — it starts the visit, takes you back to one already started, and opens a closed one to read; from the Patient Hub, **Open visit** / **Walk-in Visit**).
  3. The system creates the encounter and opens the **visit page** (`/encounters/:id`) on its **Diagnosis** section (see US-DOC-03).
  4. *(v1.49)* When you are done, **Close visit** on the patient's row (or on the visit page) completes the visit after a confirmation — the invoice goes to reception and the row moves to **Closed visits**. It does not end the treatment case: switch on **Treatment finished** only when the whole course is over. Reopening a closed visit stays with the Owner or an Admin.
  - *(v1.37, owner 2026-10-23)* While the clinic collects the consultation before the waiting room and this visit costs something (a new consultation), a walk-in goes through the desk: the patient file shows **Walk-in check-in** (with you as the doctor) instead of **Walk-in visit** — the patient pays (or is let in with a reason), then you start the visit from the waiting room. A free follow-up, or a clinic with the setting off, keeps **Walk-in visit**.
- **Expected Outcome & System Side Effects:**
  - Encounter state: `In-Progress`.
  - Linked appointment state: `Checked-In` -> `In-Progress`.
  - Encounter start timestamp is recorded.

---

### US-DOC-03: Working Through the Visit Page — Cards and Section Buttons
- **User Story:**
  > *As a Doctor, I want the visit page to show the patient and this visit at a glance, with one large button per part of the visit, so that I open exactly the section I need and see at once what is already done.*
- **Permissions Required:** `encounters:read`, `encounters:update` (each button shows only with its own grant: **Dental chart** `dental_chart:read`, **Periodontal chart** `perio_chart:read`, **Treatment plan** `treatment_plans:read`, **Documents** `documents:read` or `documents:upload`)
- **UI Route:** `/encounters/:id?panel=history|diagnosis|procedures|chart|perio|plan|documents|summary` (*v1.49*: the old `complaint` and `findings` addresses open **Diagnosis**)
- **How to Do the Job (Step-by-Step):**
  1. Open the visit (**Open visit**, or the **Visits** tab). At the top, side by side:
     - the **patient card** — name, file number, phone, age;
     - the **This visit** card — date, file type (the visit category), provider, appointment, and the visit's actions (cancel, reopen, *Treatment finished*).
  2. Below is a row of large buttons: **Visits · Diagnosis · Services · Dental chart · Periodontal chart · Treatment plan · Documents · Summary**. Each shows a tick when its part is done, or a count (visits, findings, services, linked periodontal exams, documents).
  3. *(v1.49)* **Visits** lists every visit of the patient you may see — this one first, marked **This visit**, then the rest, 20 at a time. Each row opens that visit; its photo button (**Add photo or X-ray**) files an X-ray or photo to that visit without leaving this one. **All visits** opens the patient file.
  4. *(v1.49)* **Diagnosis** holds, in this order: the intake, the chief complaint, **Signs and symptoms**, the clinical and examination notes (**Save notes** keeps the complaint and both notes) and **Diagnosis** (diagnoses and chronic conditions, with the chart's suggestions).
  5. Click a button to show that section alone. The address keeps it (`?panel=`), so a refresh or a shared link opens the same section. Switch between sections freely — unsaved notes and drafts in the other sections are kept.
  6. Finish on **Summary**: review the recap and its soft warnings, set the follow-up, then click **Close visit** (US-DOC-10).
- **Expected Outcome & System Side Effects:**
  - An open visit starts on **Diagnosis**; a finished visit opens on **Summary**.
  - Ticks follow the saved data (a diagnosis, a chart change or *Mark chart reviewed*, a service, a plan linked to the visit, visit completed) and never block **Close visit**. While the visit has no diagnosis, **Services** reminds you, with **Open Diagnosis**.
  - The sticky header keeps the visit actions and the patient strip (alerts, intake). The old sticky step bar and the header's *Dental chart* shortcut are gone (MVP §9 rule 16, revised 2026-10-19).
  - *(v1.36)* The complaint, clinical notes and examination notes each have a **Suggestions** button: ready sentences in one click instead of typing (US-ALL-11).

---

### US-DOC-04: Interactive Dental Charting (Odontogram)
- **User Story:**
  > *As a Doctor, I want an interactive graphical dental chart supporting Palmer, FDI, and Universal notations with 2D/3D anatomy to record tooth status, conditions, and existing restorations.*
- **Permissions Required:** `dental_chart:read`, `dental_chart:write`
- **UI Route:** `/encounters/:id?panel=chart` (the visit's **Dental chart** button) or `/patients/:id` (Chart tab)
- **How to Do the Job (Step-by-Step):**
  1. Open the Odontogram (on the visit, click the **Dental chart** button). Choose preferred notation via preferences:
     - **FDI World Dental Federation** (e.g., `11, 21, 36, 47`).
     - **Universal Numbering System** (e.g., `#1` through `#32`).
     - **Palmer Notation** (e.g., `⏌1`, `⎿6`).
  2. Choose visual style: **Basic** (geometric surface layout) or **Advanced** (anatomical crowns and roots).
  3. To record tooth status:
     - Click the tooth crown or root.
     - Set status: `Present`, `Missing`, `Impacted`, `Unerupted`, `Implant`, `Extracted`.
  4. To record surface conditions:
     - Click the specific surfaces on the 5-surface selector: **Mesial (M)**, **Distal (D)**, **Occlusal/Incisal (O/I)**, **Buccal/Facial (B/F)**, **Lingual/Palatal (L/P)**.
     - Select condition: *Caries*, *Defective Restoration*, *Fracture*, *Wear / Attrition*, *Erosion*.
  5. To record existing restorations:
     - Mark existing *Composite Fill*, *Amalgam Fill*, *Crown*, *Veneer*, *Post & Core*, *Bridge Pontic*.
  6. Click **Save Tooth Condition**.
- **Expected Outcome & System Side Effects:**
  - Odontogram re-renders with standard dental color-coding (Red = Pathology / Needs Treatment; Blue/Grey = Existing Work; Green = Planned Work).
  - The chart keeps its light colours in dark mode, so clinical colours never change (US-ALL-01).

---

### US-DOC-05: Diagnostic Coding (Bilingual Catalog & ICD-10)
- **User Story:**
  > *As a Doctor, I want to assign standardized ICD-10 diagnoses to teeth and encounters with Arabic/English search so that insurance claims and medical records are clinically valid.*
- **Permissions Required:** `encounters:update`, `clinical_catalog:read`
- **UI Route:** `/encounters/:id?panel=findings` (the visit's **Diagnosis** button)
- **How to Do the Job (Step-by-Step):**
  1. Click the **Diagnosis** button on the visit page. In the **Diagnoses** panel, click **+ Add Diagnosis**.
  2. Type code or keywords in English or Arabic in the combobox:
     - e.g., `K02.1` (*Caries of dentine* / *تسوس العاج*).
     - e.g., `K04.0` (*Pulpitis* / *التهاب لب السن*).
     - e.g., `K05.3` (*Chronic periodontitis* / *التهاب دواعم السن المزمن*).
  3. Select certainty: `Suspected`, `Confirmed`, `Differential`.
  4. Select tooth association (e.g., Tooth 26) or mark as *Generalized / Whole Mouth*.
  5. Click **Attach Diagnosis**.

---

### US-DOC-06: Procedure Documentation & Condition Resolution
- **User Story:**
  > *As a Doctor, I want to record completed clinical procedures, link them to treated teeth, and automatically resolve diagnosed conditions so that the dental chart reflects the treated state.*
- **Permissions Required:** `encounters:update`, `dental_chart:write`
- **UI Route:** `/encounters/:id?panel=procedures` (the visit's **Services** button)
- **How to Do the Job (Step-by-Step):**
  1. Click the **Services** button on the visit page. In the **Procedures Performed** section, click **+ Add Procedure**.
  2. Select the service from the catalog (e.g., *Class II Composite Restoration (MOD)*).
  3. Specify the treated **Tooth numbers** (e.g., Tooth 36) and treated surfaces (`M`, `O`, `D`). Several teeth can be typed with commas (`36, 37`) or picked together with **Pick on chart** → **Use selection**; saving records one procedure per tooth, with the chosen surfaces as each tooth has them (occlusal on a back tooth, incisal on a front one), and the total shows all of them (owner, 2026-10-23). Editing a recorded procedure keeps its one tooth. *(v1.49)* The quantity follows the teeth: it reads **Quantity: 2 (one per tooth)** and each tooth's procedure is quantity 1 (a denture or bar spanning teeth, and a service without a tooth, keep a quantity you type).
  4. *(v1.49)* **For diagnosis** is already chosen: the diagnosis of that tooth, else the visit's only one. Pick another, or an earlier visit's diagnosis for a later stage of the same work (root canal stage 2). When the clinic turns on **Services need a diagnosis** (Organization settings, Owner), a service is not saved without one — with none on the visit, the dialog reminds you, offers **Open Diagnosis** and lets you record one right there with **Add diagnosis**.
  5. Check the **Resolves Condition** box:
     - Pick the active condition on that tooth (e.g., *Caries - MOD*).
  6. Enter clinical notes: materials used, anesthesia type, batch/lot numbers, complications.
  7. Click **Save Procedure**. *(v1.49)* The list shows each service's **Tooth** (with its surfaces, in your notation) and what it is **Linked to**.
  8. To remove services recorded by mistake: tick each one (or **Select all services**), click **Cancel selected (n)** and confirm (the list names each tooth). Services are cancelled, never deleted — as *Cancel procedure* inside a service's dialog (2026-10-21, tester's note N7). A diagnosis a live service is linked to cannot be removed until that service is cancelled.
  9. The list starts with the visit's **consultation** (*New consultation* or *Follow-up consultation*) with the amount it is billed at and where: *Added to the invoice when the visit is completed*, *Check-in invoice — Paid* (paid at reception), *Visit invoice — Draft*, *No fee* or *No charge — …*; the invoice number opens the invoice. It is read-only (the fee comes from the doctor's or the clinic's fees and is changed on the invoice) and counts in the visit total (MVP v1.38 §12 rule 35).
  10. Under the total the section says where the invoice comes from: on an open visit it is prepared for reception when the visit is closed (**Close visit** is there for the doctor); on a finished visit, **Open invoice** or **Create invoice** (tester's note N6).
  11. *(v1.50)* **Send the bill without closing the visit**: under the services, **Send insurance bill** or **Send cash bill** (one **Send bill** when the patient has no insurance in force on the visit day) prepares the visit's draft for reception — the visit stays open and reception collects from the waiting room. The section then shows *Bill sent — Draft / Issued / Paid* and **Open invoice**. A service added afterwards shows *Services not on the bill: n* and **Send again** — a draft is rebuilt; a bill already paid gets a new bill with the added services only (never the consultation again). Nothing billable (a free follow-up, everything on a plan invoice, the consultation paid at check-in) is refused with the reason. **Close visit** at the end refreshes the bill as you sent it (cash stays cash).
  12. *(v1.50)* **Collected by**: each row shows the invoice that bills it with its state (*Draft*, *To pay*, *Part paid*, *Paid*) or *Not billed yet*; reception, the accounts desk and the Owner also see who took the money ("Mona +1" — click for each amount and method); a doctor sees the state only.
- **Expected Outcome & System Side Effects:**
  - Procedure row is logged with provider ID, timestamp, and standard fee.
  - Linked tooth condition status transitions to `Resolved`.
  - Odontogram updates the visual rendering from Red (Pathology) to Blue (Completed Restoration).
  - Billable items become immediately available for invoice generation.
  - The **Services** button shows the new count and its tick.
  - Cancelled services revert the plan items and chart work they completed and stay listed as *Cancelled*.

---

### US-DOC-07: Comprehensive Periodontal Charting & Staging
- **User Story:**
  > *As a Doctor, I want to conduct a 6-site full-mouth periodontal examination, generate graphical pocket depth charts, compare past exams, and calculate AAP/EFP staging.*
- **Permissions Required:** `perio_chart:read`, `perio_chart:write`, `perio_chart:analyze`
- **UI Route:** `/patients/:patientId/perio/:examId`
- **How to Do the Job (Step-by-Step):**
  1. From the encounter or Patient Hub, click **+ New Periodontal Exam**.
  2. Record pocket depths (PD) and clinical attachment levels (CAL) across all 6 sites per tooth:
     - Distobuccal, Midbuccal, Mesiobuccal, Distolingual, Midlingual, Mesiolingual.
  3. Record indices: Plaque Index, Gingival Index, Bleeding on Probing (BOP%), Furcation Involvement (Grade I–III), Mobility (Class 1–3).
  4. Review the auto-generated **PerioGraph** (Buccal & Lingual visual pocket profiles).
  5. Click **Compare with Previous Exam**:
     - Highlights sites with ≥ 2 mm pocket reduction (improvement) in green, and ≥ 2 mm pocket deepening (disease progression) in red.
  6. Click **Finalize Exam** (locks exam into `Completed` status).

---

### US-DOC-08: Treatment Planning (Phased & Multi-Disciplinary)
- **User Story:**
  > *As a Doctor, I want to create multi-phase treatment plans with cost estimations so that the patient understands the clinical sequence and financial investment.*
- **Permissions Required:** `treatment_plans:write`, `treatment_plans:read`
- **UI Route:** `/treatment-plans` or inside `/patients/:id`
- **How to Do the Job (Step-by-Step):**
  1. Open the Patient Hub and click **+ New Treatment Plan**.
  2. Enter **Plan Title** (e.g., *Comprehensive Rehabilitation — Aesthetic & Implant*).
  3. Organize treatment into chronological phases:
     - **Phase 1: Urgent & Hygiene** (e.g., *Scaling & Root Planing*, *Emergency Pulpectomy*).
     - **Phase 2: Restorative & Surgical** (e.g., *Implant Placement Tooth 46*, *Crowns 11, 21*).
     - **Phase 3: Maintenance & Recall**.
  4. Add planned procedures to each phase:
     - Select service, tooth number, quantity, and estimated cost. A new item may name several teeth (`11, 21` or **Pick on chart**): one planned procedure is added per tooth (owner, 2026-10-23).
  5. Click **Save Draft Plan**.
- **Expected Outcome & System Side Effects:**
  - Treatment plan status: `Draft`.
  - Total estimated cost and patient copay calculated dynamically.
  - Odontogram displays planned procedures in the "Planned Work" layer (Green indicators).

---

### US-DOC-09: Treatment Plan Acceptance & Patient Consent
- **User Story:**
  > *As a Doctor, I want to present the treatment plan to the patient, record their acknowledgment (verbal, or a signed form), and accept the plan so that procedures can be scheduled.*
- **Permissions Required:** `treatment_plans:write` (plus `documents:upload` to file a signed form)
- **UI Route:** `/treatment-plans/:id`
- **How to Do the Job (Step-by-Step):**
  1. Open the drafted treatment plan.
  2. Click **Present** (Transitions `Draft` -> `Presented`; the plan needs at least one planned procedure).
  3. Review the phases and total investment with the patient.
  4. When the patient agrees, click **Accept...**. In the *Accept plan* dialog:
     - **Acknowledgment**: choose *Verbal* or *Signed*.
     - For *Signed*: optionally attach the scanned form in **Signed form file (optional)** (offered to users who may upload documents).
     - Optionally add a **Note**.
  5. Click **Accept plan**. (If the acceptance is refused after the file was uploaded, **Retry** accepts without uploading it again.)
- **Expected Outcome & System Side Effects:**
  - Status transitions: `Presented` -> `Accepted` (the acceptance time is recorded); the plan moves to `In Progress` when its first planned procedure is scheduled or completed.
  - Prices and discounts are locked from acceptance; later content changes are made by an Owner or Admin.
  - A signed form is filed in the patient's documents as a consent form titled *Signed acceptance form {plan number}*, and opens from the plan's **Signed form** button.
  - Reception desk can now book future appointments directly linked to planned procedures.

---

### US-DOC-10: Follow-Up Planning & Encounter Finalization
- **User Story:**
  > *As a Doctor, I want to specify follow-up recall timing, complete the encounter, and lock clinical notes so that medical and legal records are tamper-proof.*
- **Permissions Required:** `encounters:update`
- **UI Route:** `/encounters/:id?panel=summary` (the visit's **Summary** button)
- **How to Do the Job (Step-by-Step):**
  1. Click the **Summary** button on the visit page.
  2. In the **Follow-Up** card:
     - Toggle: *Follow-up required: Yes*.
     - Select suggested timeframe (e.g., *1 week*, *2 weeks*, *6 months*).
     - Specify reason (e.g., *Suture removal*, *Crown cementation*, *Routine checkup*).
  3. Review the recap — diagnoses, procedures, intake, linked periodontal exams and documents, and notes:
     - Resolve any soft warning if you wish (e.g., *No diagnosis recorded*, *Follow-up is needed but no appointment is booked*). Warnings never block completion.
  4. Click **Close visit** (*v1.49*; was **Complete visit**) — here or on the patient's row of your waiting room. It does not end the treatment case (*Treatment finished* does).
- **Expected Outcome & System Side Effects:**
  - Encounter transitions from `In-Progress` -> `Completed`.
  - Appointment transitions from `In-Progress` -> `Completed`.
  - Clinical encounter record becomes **read-only** (immutable); opening the finished visit later lands on **Summary**.
  - Follow-up item enters the receptionist's recall dashboard.
  - Billing desk receives notification for checkout.

---

### US-DOC-11: Clinical Exchange & Research Data Export
- **User Story:**
  > *As a Doctor, I want to export anonymized clinical records or exchange patient charts in standard FHIR / CSV formats for specialist referral or clinical research.*
- **Permissions Required:** `clinical_data:export_anonymised` (own patients)
- **UI Route:** `/patients/:id` (Odontogram / Perio tabs -> Exchange Menu)
- **How to Do the Job (Step-by-Step):**
  1. On the patient's chart or perio exam, click the **Clinical Exchange** menu.
  2. Select **Export Format**:
     - **HL7 FHIR R4 JSON** (Standard medical interoperability bundle).
     - **CSV / Excel** (Tabular tooth conditions and perio depths).
     - **Anonymized Export** (Strips patient name, phone, national ID; retains clinical age/gender).
  3. Click **Generate Export File**.
- **Expected Outcome & System Side Effects:**
  - Standardized package downloaded.
  - Audit trail records `clinical_data:export_anonymised`.

---

### US-DOC-12: Provider Earnings & Personal Productivity Review
- **User Story:**
  > *As a Doctor, I want to view my individual performance report showing completed visits, production revenue, and commission share so that I have transparent visibility into my income.*
- **Permissions Required:** `invoices:read` (a doctor reads only their own figures)
- **UI Route:** `/billing/income`
- **How to Do the Job (Step-by-Step):**
  1. Open **Billing → Provider income** from the sidebar, or click **My income** on your card on the Dashboard.
  2. Pick the period: **This month**, **Last month** or **Custom** (then the *From date* and *To date* fields).
  3. Read the two totals: **Billed** (issued invoices, by issue date) and **Collected** (payments less refunds, by payment date).
  4. Check the two tables: by **Day** (*Billed*, *Collected*) and by **Service** (*Quantity*, *Amount*).
  5. *(v1.33, owner decision D6)* Open **Invoices** to see the invoices behind *My income*: the invoices of your visits, of your own treatment plans and the check-in invoices of your appointments — as a summary (totals, status and your name in the doctor column, without payment rows). Another doctor's invoices are not listed and cannot be opened.
- **Expected Outcome & System Side Effects:**
  - Every amount *My income* counts is on an invoice in your **Invoices** list. An invoice belongs to its visit's doctor, else its treatment plan's doctor, else its appointment's doctor (a consultation paid at check-in).
  - In the *Waiting room*, a card whose consultation was taken at reception shows you its chip — *Paid*, *Part paid*, *To pay* or *Draft* — state only, with no payment action.
  - The page has no print, PDF or CSV, and no commission or net earnings. For a printable copy use **Reports** → **Revenue** → *By doctor* (**Print** or **Download CSV**); it shows the same billed and collected figures.
  - The Owner, Admin and Accountant see a *Choose a provider* list; a doctor sees only their own figures.

### US-DOC-13: Mapping a Patient's Skin Lesions
- *(v1.34 — dermatology clinics, beta)*
- **User Story:**
  > *As a dermatologist, I want to mark each lesion on a body map with its type, size and colour, so that every examination is documented in the same place.*
- **Permissions Required:** `derm_chart:write`
- **UI Route:** `/patients/:id?tab=skin` or `/encounters/:id?panel=skin` (the visit's **Skin** button)
- **How to Do the Job (Step-by-Step):**
  1. Click the body where the lesion is, on the front or back view (or choose the body site, view and side below the map and click **Place lesion**).
  2. Fill the type (macule, papule, plaque, naevus…), size in mm, colour, border, distribution and a note → **Save Changes**.
  3. Later: select the lesion → **Edit lesion** to move it to another site, flag **Clinical concern**, or mark it *Resolved* or *Removed* with a date.
- **Expected Outcome & System Side Effects:**
  - The lesion takes the patient's next number (never reused) and appears as a numbered marker; the map is never mirrored in Arabic.
  - A lesion can be deleted only on the day it was created and only before anything was recorded on it; otherwise it is resolved.
  - If someone else saved the lesion after you opened it, your save still wins and you are told.

### US-DOC-14: Following a Lesion With Photographs
- *(v1.34 — dermatology clinics, beta)*
- **User Story:**
  > *As a dermatologist, I want to compare a lesion's photographs side by side, so that I can see whether it changed.*
- **Permissions Required:** `derm_chart:read` (to compare), `derm_chart:observe` (to add)
- **UI Route:** `/patients/:id?tab=skin` → the lesion → **Compare photographs**
- **How to Do the Job (Step-by-Step):**
  1. Add observations and photographs at each visit (US-AST-06).
  2. Click **Compare photographs**, choose *Before* and *After* — the dates and recorded sizes show under each picture.
- **Expected Outcome & System Side Effects:**
  - Opening a photograph is recorded in the audit log as a sensitive read.
  - **Lesion summary** prints the body map, every lesion with its latest observation, the latest photograph of each active lesion and the biopsy results (Arabic right to left).

### US-DOC-15: Biopsies Until the Patient Is Told
- *(v1.34 — dermatology clinics, beta)*
- **User Story:**
  > *As a dermatologist, I want every biopsy to stay on my list until its result is recorded and the patient is told, so that no pathology result is lost.*
- **Permissions Required:** `derm_chart:write`
- **UI Route:** the lesion → **Record biopsy**; **Follow-ups** (`/follow-ups`)
- **How to Do the Job (Step-by-Step):**
  1. **Record biopsy**: date, method (shave, punch, incisional, excisional), laboratory and specimen label.
  2. When the report arrives: **Record result** — the diagnosis (catalogue search, or typed as in the report) and the margins.
  3. After telling the patient: **Patient told** — the date and how (in person, by phone, by message). A lost specimen: **Cancel** with a reason.
- **Expected Outcome & System Side Effects:**
  - The biopsy shows on **Follow-ups** (*awaiting the result*, then *result in, patient to be told*) until the patient is told; after 14 days without a result it is in your bell (and the Owners').
  - A result clears the lesion's ABCDE warning; an excisional biopsy with clear margins marks the lesion *Removed*.
  - The patient timeline shows the lesion, observations and biopsies.

### US-DOC-16: Dermatology Procedures, Settings and Courses
- *(v1.34 — dermatology clinics, beta)*
- **User Story:**
  > *As a dermatologist, I want to record a laser, cryotherapy or injection session with its settings and plan repeated sessions, so that each session is reproducible and billed.*
- **Permissions Required:** `encounters:update`, `derm_chart:write`, `treatment_plans:write` for courses
- **UI Route:** `/encounters/:id?panel=procedures` (the visit's **Services** button); `/treatment-plans`
- **How to Do the Job (Step-by-Step):**
  1. In the visit, click **Services** → **Add procedure**, pick a dermatology **Service** and click **Save Changes**. The clinic received 16 starter services, priced 0 until you set a price in **Services**.
  2. Click **Edit** on the procedure's row. The **Dermatology settings** section appears.
  3. Choose the **Kind** — *Laser or light*, *Cryotherapy* or *Injection* (pre-chosen from the service).
  4. Fill its fields: laser — *Device*, *Wavelength (nm)*, *Fluence (J/cm²)*, *Spot size (mm)*, *Pulses*, *Treated area*; cryotherapy — *Freeze cycles*, *Freeze time (seconds)*; injection — *Product*, *Dose*, *Units*, *Injection sites*.
  5. Tick the **Lesions treated** and click **Save settings**.
  6. For a course: add the sessions as planned procedures on a treatment plan (US-DOC-08). At each session, pick the item in **From treatment plan** in the procedure dialog; saving completes that session on the plan.
- **Expected Outcome & System Side Effects:**
  - The treated lesions list the procedure under **Treatments**; billing follows the usual invoice rules.
  - On a new, unsaved procedure the section says *Save the procedure first — then open it again to record its dermatology settings.*
  - The section shows only in a clinic with the dermatology module, and only for a dermatology service.
  - **From treatment plan** lists items of accepted or in-progress plans only.

### US-DOC-17: Recording Periodontal Microbiology Samples
- **User Story:**
  > *As a Doctor, I want to record a patient's periodontal bacteria test results and compare two samples, so that I can see whether treatment changed the bacteria.*
- **Permissions Required:** `microbiology:read` (to see), `microbiology:write` (to add, correct or delete) — Owner, Admin, Doctor and Assistant by default
- **UI Route:** `/patients/:id?tab=perio` (the patient file's **Periodontal** tab → **Microbiology** card)
- **How to Do the Job (Step-by-Step):**
  1. Open the patient file → **Periodontal** tab. The **Microbiology** card is under the exams.
  2. Click **Add sample**.
  3. Enter the **Sample date** (today by default), **Sites sampled** (e.g. `16 MB, 46 DL`) and the **Laboratory**.
  4. Type each panel value from the lab report: 0, or the power of ten from 1 to 9 (5 means 10⁵). The panel has 11 species (*A. actinomycetemcomitans*, *P. gingivalis*, *T. forsythia* …) and **Total bacterial load**.
  5. Add **Notes** if needed and click **Save Changes**.
  6. Choose a sample date in **Sample**. The radar chart and the list under it show its 12 values; values above 0 are highlighted.
  7. To compare, choose another date in **Compare with**: its shape is drawn over the first. **No comparison** removes it.
  8. To fix a wrong sample, choose its date, click **Correct**, change the values and save. To remove it, click **Delete** and confirm *Delete this sample?* with **Delete sample**.
- **Expected Outcome & System Side Effects:**
  - The samples are listed newest first. A value field takes 0–9 only (a larger number becomes 9).
  - Without `microbiology:read` the card is hidden (reception, accounting). **Add sample**, **Correct** and **Delete** show only with `microbiology:write`.
  - A deleted sample leaves the chart and the comparison; the deletion is kept in the audit log.
  - The radar chart stays light in dark mode, like the other clinical drawings.

### US-DOC-18: Writing and Printing a Prescription
- **User Story:**
  > *As a Doctor, I want to write a prescription inside the visit, see safety warnings for this patient and print a bilingual A5 prescription, so that the patient leaves with clear, checked instructions.*
- **Permissions Required:** `prescriptions:read` (to see), `prescriptions:write` (to write — a Doctor on the visits they provide), `prescriptions:print` (to print); issuing also needs **Provider** status and a **licence number** on your staff details. Module `core.prescriptions` (every plan).
- **UI Route:** `/encounters/:id?panel=prescription` (the visit's **Prescription** section, right after **Diagnosis**)
- **How to Do the Job (Step-by-Step):**
  1. In **Diagnosis**, click **Prescribe** on a diagnosis row — the **Prescription** section opens with that diagnosis linked (or open the section from the section buttons).
  2. Click **Add a drug**: the clinic's most used drugs are listed; pick one, or type a name to search (Arabic, English or a brand name). A name not on the list can be added as a *typed drug* (it is not checked).
  3. The line is filled with the drug's usual dose, frequency, days, quantity and directions (in the print language first). Change what you need; **When needed** asks for its reason; **Do not substitute** prints on the line.
  4. Read **Safety warnings** (allergy, cross-allergy, the patient's medicines, conditions, pregnancy text, two drugs of one class or a running course, daily maximum, age). Info and caution need nothing.
  5. Click **Issue and print**. With a **High** warning the button reads **Issue anyway** — type an optional reason and click it; your acknowledgement is recorded.
  6. The prescription gets its number `RX-YYYY-NNNNN` and opens the A5 print (Arabic or English by the patient's language, the generic names in Latin, a QR of the number and the verification code). **Print** reprints it; the menu saves the PDF or files it in the patient's documents (category *Prescription*).
  7. A wrong prescription: **Correct** (while the visit is open or on the day it was closed) cancels it and opens a copy as a draft; **Cancel prescription** asks for a reason (3–300 characters).
- **Expected Outcome & System Side Effects:**
  - Several prescriptions per visit, each numbered on its own at issue; an issued prescription never changes — a reprint of a cancelled one says *CANCELLED*.
  - Prescriptions are written only while the visit is open or on the day it was closed; afterwards the section is read-only.
  - Without a licence number the draft can be saved but not issued (the section says where the licence is added).
  - The section shows its count and a tick once one is issued; the visit **Summary** lists them; **Next steps** offers **Print prescription**; the patient's timeline shows issued and cancelled prescriptions.
  - Controlled drugs are never offered (the national platform is used for them). Every draft, issue, acknowledgement, cancel and correction is in the audit log.

### US-DOC-19: Prescribing Faster — Sets, Repeat and Child Doses
- **User Story:**
  > *As a Doctor, I want to prescribe my usual combinations in one click, repeat an earlier prescription, and have a child's dose worked out from the weight, so that prescribing takes seconds and children are dosed safely.*
- **Permissions Required:** `prescriptions:write` (your own sets and drafts); sending also needs `prescriptions:print` and `messages:send`.
- **UI Route:** `/encounters/:id?panel=prescription` (sets, child doses, *Send*); the patient file's **Overview** (*Recent prescriptions*, *Repeat*)
- **How to Do the Job (Step-by-Step):**
  1. **A set:** in the **Prescription** section the set chips sit above **Add a drug** — the sets for this visit's diagnoses first, then your own, then the clinic's. Click one: the draft opens with its drugs (their usual dose unless the set says otherwise) and the visit's confirmed diagnosis linked. **Issue and print** — section, chip, issue = 3 clicks. A drug of the set that was switched off or is controlled is left out and named in a notice.
  2. **Save as my set:** on a draft, click **Save as my set**, give it a name (Arabic and / or English) and, if you like, the diagnosis codes it is for. You keep up to 50 sets; nobody else sees them.
  3. **A child (under 12):** with a weight recorded in the last 30 days, each drug with a children's range shows its hint — *20 kg · 30 mg/kg = 600 mg → 12 mL* — and **Use weight dose** sets the line (mL rounded to half a millilitre, never above the adult single dose). Without a recent weight a caution asks for one: **Record weight** takes you to the visit's intake. A set or a repeat is dosed from the weight by itself. A dose outside the drug's range for the weight raises a **High** warning.
  4. **Repeat:** in the patient file's **Overview**, the **Recent prescriptions** card lists the last three (**Print** on each); **Repeat** (shown while you have an open visit with the patient) makes a draft there with the same drugs — checked again, the child's doses worked out again, no diagnosis copied.
  5. **Send to patient:** on an issued prescription (or **Next steps → Send prescription**), pick the channel and send — the text has the number, the drugs on one line, the verification code and your name.
- **Expected Outcome & System Side Effects:**
  - While a course runs, the patient's header and the visit strip show **On course: Amoxicillin until 3 Nov** — the patient's medicine list is not changed. Two drugs of one class (or one the patient is still taking) raise a **High** warning.
  - The patient's **No known allergies** silences the allergy caution; *not recorded* keeps it. A pregnancy or breastfeeding flag is checked like the condition text.
  - Every set change, draft, issue and send is in the audit log.

---

## 6. Persona 4: Accountant / Billing Specialist

**Role Slug:** `accountant`  
**Primary Mission:** Maintain clinic financial integrity, manage invoices and payments, reconcile insurance company claims, execute refunds/credit notes, oversee daily drawer closings, and deliver financial reports.

---

### US-ACC-01: Unbilled Visits Inspection & Invoice Generation
- **User Story:**
  > *As an Accountant, I want to review all unbilled completed encounters and generate official invoices so that no clinical revenue is lost.*
- **Permissions Required:** `invoices:read`, `invoices:create` (*Mark no charge*: `invoices:update`)
- **UI Route:** `/billing/invoices?view=visits` (Invoices → *Visits to invoice*)
- **How to Do the Job (Step-by-Step):**
  1. Open **Billing → Invoices** and switch the view at the top to **Visits to invoice**.
  2. The list opens on **Not invoiced** (completed visits with no invoice). The other lists are **No charge** and **Drafts not issued** (drafts older than two days). You can filter by provider.
  3. On the visit's row, click **Create invoice**. The visit's draft opens with its consultation and procedure lines at their prices. (A draft not issued: **Open**.)
  4. Check the lines and click **Issue**. The invoice takes its number (e.g. `INV-2026-00412`) and its lines are frozen.
  5. A visit that should not be charged: click **Mark no charge** on its row and write a note.
- **Expected Outcome & System Side Effects:**
  - Status `Draft` → `Issued`; the patient's balance shows the new amount owed.
  - Completing a visit already prepares its draft when there is something to bill; this list catches the visits left without one.

---

### US-ACC-02: Invoice Adjustments, Discounts & Insurance Splits
- **User Story:**
  > *As an Accountant, I want to apply promotional discounts, tax configurations, and insurance company copay splits to an invoice.*
- **Permissions Required:** `invoices:create` (preparing a draft; setting or changing a discount also needs `invoices:discount`)
- **UI Route:** `/billing/invoices/:id`
- **How to Do the Job (Step-by-Step):**
  1. Open the target **draft** invoice. Only a draft can be adjusted; an issued invoice changes only by a credit note (US-ACC-04).
  2. To apply an invoice discount:
     - Click **Edit details**. Under **Invoice discount** choose *None*, *Amount* (a fixed monetary amount in the clinic's currency) or *Percent*, then enter the **Discount**. There is no reason field.
     - *(v1.33)* The discount controls show only to holders of *Invoices — Discount* (US-OWN-02), and the discount must stay within the clinic's *Maximum discount per invoice (%)* unless you are the Owner or an Admin (US-ADM-04).
  3. The insurance split is not typed on the invoice. It comes from the patient's *File type and insurance* on the patient file (an insurance file needs the patient's ID number and type — US-REC-01): the patient pays the copay percentage and the insurance company the rest. After the coverage changes on the file, click **Refresh** on the draft to work the shares out again; **Bill as** switches the draft between the patient's coverage and cash (US-REC-09).
  4. Review recalculated:
     - Subtotal -> Discount -> Net Taxable -> VAT (if applicable) -> **Patient Share** -> **Insurer Share**.
  5. Click **Save Changes** in the *Edit details* dialog (the due date and notes are edited there too).

---

### US-ACC-03: Multi-Method Payment Recording & Split Receipts
- **User Story:**
  > *As an Accountant, I want to record split payments across multiple payment channels (Cash, Card, Bank Transfer) and issue an official receipt.*
- **Permissions Required:** `payments:create`
- **UI Route:** `/billing/invoices/:id` (or **Record payment** on the invoice's row in **Invoices**)
- **How to Do the Job (Step-by-Step):**
  1. Open the issued invoice and click **Record payment**.
  2. The **Amount** is filled with the balance due and the **Method** is *Cash*. Change them if needed: *Cash*, *Card*, *Bank transfer* or *Other*.
  3. Add a **Reference number** (e.g. the card terminal's `TXN-98412`) and **Notes** if needed.
  4. Click **Save payment**.
  5. On the confirmation (*Payment PAY-… recorded*), open **Receipt** → **Print**, **Save PDF** or **Save to documents**.
  6. Part cash, part card: save the cash amount first (e.g. `500.00`, *Cash*), then click **Record payment** again for the rest (`1,500.00`, *Card*). Each payment has its own receipt.
- **Expected Outcome & System Side Effects:**
  - The dialog takes one amount and one method; there is no split form, and the payment is dated today (no date field).
  - Fully paid → *Paid*; part paid → *Partially paid*, and the dialog shows the *Balance left on the invoice*. An amount above the balance is refused.
  - Each payment appears in the invoice's **Payments** table (with its own **Receipt**), in **Billing → Payments** and in the **Cash summary** by method and receiver. There is no cashier shift.

---

### US-ACC-04: Refund Processing & Credit Note Issuance
- **User Story:**
  > *As an Accountant, I want to process approved refunds or issue credit notes against cancelled treatments with an audit trail.*
- **Permissions Required:** `payments:refund` (credit note: `invoices:update`)
- **UI Route:** `/billing/payments` or `/billing/invoices/:id`
- **How to Do the Job (Step-by-Step):**
  1. Find the payment in **Billing → Payments** (filter by dates or method), or in the invoice's **Payments** table.
  2. Click **Refund** on the payment's row. The *Refund payment* dialog shows how much can still be refunded.
  3. The **Amount** is filled with all of it — lower it for a part refund. Enter the **Reason** (required).
  4. Choose **Correct a payment entry error** only if the receipt was entered as received by mistake, then confirm the refund.
  5. Use **Return requests** for a billed service return or **Discount after payment** from the invoice for a discount. A percentage is of the patient share before tax, and the credit note carries its tax. Earlier invoice-level credit notes count toward the cumulative ceiling. A discount above the ceiling, or one asked by someone who cannot issue credit notes, waits for another authorized person in **Invoice discount requests**; the requester can withdraw it but not decline it.
  6. Review the change to the balance and choose to keep the patient credit, refund it to the original receipts, or apply it to another outstanding invoice for the same patient.
- **Expected Outcome & System Side Effects:**
  - An ordinary refund is limited to the available credit and the eligible original receipt amount. It uses the original payment method.
  - Applying credit updates both invoices and appears on the patient statement. The cash summary reflects actual receipts and refunds.
  - A credit note is numbered `CN-YYYY-00001` and listed under the invoice's **Credit notes**, printable from its **Credit note** button. Crediting an amount already paid leaves a *Credit due*, returned with **Refund**.
  - Refunds show as negative amounts in the Cash summary (US-ACC-06); refunds and credit notes are in the audit log.
  - The owner can review past refunds under **Reports → Review historical refunds**, filtering by branch and date.

---

### US-ACC-05: Insurer Receivables & Claim Settlement
- **User Story:**
  > *As an Accountant, I want to track outstanding insurance receivables and record the payments an insurance company sends, spread over the invoices they settle.*
- **Permissions Required:** `income:read` (see the receivables), `invoices:update` (record or reverse an insurer payment)
- **UI Route:** `/billing/receivables`
- **How to Do the Job (Step-by-Step):**
  1. Open **Billing -> Receivables** (`/billing/receivables`).
  2. Pick the **Insurance company** (e.g., *Bupa*, *AXA*, *Tawuniya*): the page shows what it still owes, aged *0-30 days*, *31-60 days*, *61-90 days* and *Over 90 days*, with its open invoices.
  3. When an insurance remittance payment arrives:
     - Click **Record insurer payment**.
     - The **Amount** is filled with everything owed and spread over the open invoices, oldest first. Change the amount, choose the **Method** (*Bank transfer*, *Cheque* or *Other*) and add the **Reference number**.
     - Change the **Allocate** amount of any invoice, or set it to nothing, so the payment covers only the invoices it settles; what is not allocated stays *on account*.
  4. Click **Save insurer payment**.
- **Expected Outcome & System Side Effects:**
  - The payment gets a number, its allocations lower each invoice's insurer balance (an invoice whose insurer share is fully covered stops being listed), and it appears under **Payments received**.
  - A mistaken payment is undone with **Reverse** and a reason: its amounts return to the invoices, and the payment stays on record.
  - The form has no deduction or disallowed-amount fields and no claim rejection reasons; an amount the insurer refuses to pay simply stays owed, or is lowered with a credit note on the invoice (US-ACC-04).
  > Gap (audit 2026-10-25): there is no batch claim submission and no recording of rejected or disallowed amounts with reasons.

---

### US-ACC-06: End-of-Day Cash Register Closing (Cash Summary)
- **User Story:**
  > *As an Accountant, I want to see everything received and refunded on a day, by payment method and by staff member, and print it, so that I can check the cash drawer against the system at the end of each day.*
- **Permissions Required:** `payments:read` at full scope *(v1.48 — the Receptionist's (a) has *My collections* instead, US-REC-13)*
- **UI Route:** `/billing/cash-summary`
- **How to Do the Job (Step-by-Step):**
  1. Open **Billing -> Cash summary** (`/billing/cash-summary`).
  2. Pick the **Date** (today by default) and, when the clinic has more than one branch, the **Branch** (your own by default).
  3. Read the day's totals: **Received**, **Refunded** and **Net**.
  4. Check the two tables **By payment method** and **By receiver** (received, refunded and net for each).
  5. Review the list of the day's payments and refunds: payment number, invoice (opens it), patient, method, received by and amount (refunds shown as negative amounts).
  6. Click **Print** to produce the day's PDF with the clinic's letterhead.
  7. *(v1.48)* To check one receptionist's drawer, click their name in **By receiver**: their collections of that day and branch open, keyed on the time each payment was recorded, with **Print hand-over slip**.
- **Expected Outcome & System Side Effects:**
  - The page reports only: counting the physical drawer and any difference is done outside the system, and nothing is locked or closed.
  - A day row of the revenue report opens this page on that day and branch.
  - The cash summary places a payment on its **payment date**; *My collections* places it on the day it was **recorded** (a back-dated payment appears on both, each on its own day).

---

### US-ACC-07: Financial & Revenue Reporting Analysis
- **User Story:**
  > *As an Accountant, I want to generate financial reports on revenue, collections, outstanding aging, and tax summaries to ensure clinic solvency.*
- **Permissions Required:** `reports:read` (scope: `financial`)
- **UI Route:** `/reports`
- **How to Do the Job (Step-by-Step):**
  1. Open **Reports** from the sidebar. An accountant sees two tabs: **Revenue** and **Outstanding**.
  2. Set the filters: **Period** (*Today*, *This week*, *This month*, *Last month*, *This year*, or *Custom* with *From* / *To*), **Group by** (*Day*, *Week*, *Month*), **Branch** (with several branches) and **Provider**.
  3. **Revenue**: read the totals *Net billed*, *Collected*, *Collection ratio* and *VAT*, each against the previous period.
  4. Then the tables: **Billed and collected** (per day, week or month), **By doctor**, **By service** (*Categories* or *Services*) and **By payment method**.
  5. **Outstanding**: the chart of amounts by days past the due date (*Not yet due*, *1–30 days* … *Over 90 days*), the **Patients who owe** list (filter **Minimum owed**) and *Insurers owe*.
  6. Click **Download CSV** on a table, or **Print** for the whole tab as a PDF.
- **Expected Outcome & System Side Effects:**
  - Each CSV download and print is recorded in the audit log.
  - Payment methods are a table, not a filter. There is no per-department figure. The Outstanding tab has no period.
  - A day row of **Billed and collected** opens that day's Cash summary (US-ACC-06).

---

## 7. Persona 5: Clinic Administrator / Practice Manager

**Role Slug:** `admin`  
**Primary Mission:** Maintain daily practice operations, configure clinical catalogs and price lists, manage staff credentials and schedules, run targeted patient communication, and oversee quality compliance.

---

### US-ADM-01: Staff User Provisioning & Credential Governance
- **User Story:**
  > *As a Clinic Administrator, I want to create user accounts for doctors, assistants, receptionists, and accountants and assign appropriate system roles and branches.*
- **Permissions Required:** `users:read`, `users:write`, `roles:read`
- **UI Route:** `/admin/users`
- **How to Do the Job (Step-by-Step):**
  1. Navigate to **Administration -> Users** (`/admin/users`).
  2. Click **+ Add User** (or **Invite by e-mail** to let the person choose their own password — see US-ADM-10).
  3. Enter staff details: First Name, Last Name, Email, Phone, Employee Number.
  4. Assign **Role** (`Doctor`, `Assistant`, `Receptionist`, `Accountant`, or custom role).
  5. If user is a Doctor:
     - Switch on **Is Provider (Doctor/Nurse)** — without it the doctor never appears in the doctor lists of booking and walk-in check-in.
     - Enter Medical Specialty (e.g., *Orthodontics*, *Periodontics*, *Prosthodontics*).
     - Enter Professional License Number.
     - Select **Default Operatory Room**.
  6. Set temporary password (must meet complexity requirements: min 8 characters, mixed case, numbers).
  7. Click **Create User**.
  8. To change roles or the provider switch later: click **Edit roles** on the user's row (dialog *Roles and booking*). The *Is Provider* switch turns on by itself when the Doctor role is given (2026-10-19).
- **Expected Outcome & System Side Effects:**
  - User record created; activation email or credentials dispatched.
  - User appears in branch assignment rosters.
  - The user counts toward the plan's user limit, and a provider toward the provider limit; going over a limit is refused with the plan message (US-OWN-08).
  - From the same list an Owner or Admin can **Reset second factor** for a person who lost their authenticator (US-OWN-06).
  - *(v1.31)* An e-mail that already has an account (the person works in another clinic) is refused here — invite the person instead (US-ADM-13).

---

### US-ADM-02: Provider Shifts & Slot Allocation Configuration
- **User Story:**
  > *As a Clinic Administrator, I want to configure doctors' working hours, days of the week, and appointment slot durations.*
- **Permissions Required:** `users:write` (any doctor); a provider may edit their own schedule with `appointments:read`
- **UI Route:** `/admin/users` → the doctor's row → **Schedule** (a dialog); a provider's own: Dashboard → **Appointments** tab → **My schedule**
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration → Users** and click **Schedule** on the doctor's row. (The button shows only for staff marked *Is Provider*.)
  2. The *Schedule — {name}* dialog lists Sunday to Saturday. A day with no hours says *Not available*; a day the branch is closed says *Branch closed*.
  3. On a working day, click **Add hours**. A range appears, filled with the branch's hours that day up to its break.
  4. Set **Opens**, **Closes** and **Slot (min)** (e.g. `09:00`–`13:00`, `30`). For a break, add a second range on the same day (e.g. `14:00`–`17:00`). The **×** removes a range.
  5. To repeat a day on other days, click **Copy to other open days**, tick the days and click **Apply**.
  6. Click **Save Changes** — *Schedule saved*.
- **Expected Outcome & System Side Effects:**
  - The booking grid offers slots of the chosen minutes inside these ranges.
  - A range outside the branch's working hours (US-ADM-03), or overlapping another range of the same day, is refused on save.

---

### US-ADM-03: Branch Working Hours & Holiday Calendar Management
- **User Story:**
  > *As a Clinic Administrator, I want to set branch operating hours, operatory rooms, and official holiday closures so that appointments cannot be booked when the clinic is closed.*
- **Permissions Required:** `branches:write`
- **UI Route:** `/admin/branch`
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration → Branch settings**. The **Branches** table is at the top; click a branch to manage it (badge *Managing*). **Add branch** and **Edit** change the branch's own details.
  2. Under it, one page with three sections (no tabs) for the chosen branch: **Rooms**, **Working hours** and **Holidays**.
  3. **Rooms — {branch}**: click **Add room**, enter *Room name*, *Code*, *Type* (*Exam*, *Procedure*, *General*), *Capacity*, *Status*, *Notes* → **Save Changes** (or **Save and add another**).
  4. **Working hours — {branch}**: on a day, click **Add hours**, enter *Opens*, *Closes* and, if needed, *Break start* / *Break end* → **Save Changes**. A day without hours shows *Closed*.
  5. To change a range, click it (*Edit hours*; tick *Apply to every day with this range* to change all alike). **Copy to…** copies a day's hours to other days.
  6. **Holidays — {branch}**: click **Add holiday**, enter *Holiday name* and *Date*, *To (optional)* for several days, and tick *Repeats yearly* if it does → **Save Changes**. With several branches, **Copy holidays from…** copies another branch's holidays.
  7. **Calling patients** *(v1.40)*: choose how *Call patient* reaches the waiting room — **Table only** (the mark on the board; a doctor working alone), **Table and sound** (every other open waiting room of the branch chimes), or **Table, sound and waiting-hall screen** (also a screen for a TV in the hall — **Open the waiting-hall screen**). One click saves it; only the Owner and Admins may change it.
- **Expected Outcome & System Side Effects:**
  - Each dialog saves on its own; there is no page-wide save.
  - Booking on a holiday or outside the hours is refused; the Today board shows *Closed — {holiday name}*.
  - A doctor's schedule must stay inside these hours (US-ADM-02).

---

### US-ADM-04: Service Price List & Billing Rules Management
- **User Story:**
  > *As a Clinic Administrator, I want to manage the clinic's service catalog, standard prices, and insurance categories so that invoices are calculated accurately.*
- **Permissions Required:** `services:write`
- **UI Route:** `/admin/services`
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration -> Services & Pricing** (`/admin/services`).
  2. Click **+ Add Service** (or edit an existing one).
  3. Specify service details:
     - Code (e.g., `D2140`), English Name (e.g., *Amalgam One Surface*), Arabic Name (*حشوة أملغم سطح واحد*).
     - Category (e.g., *Restorative*, *Endodontics*, *Surgical*, *Preventive*).
     - Standard Fee (Base Price).
     - Estimated Clinical Duration (minutes).
     - Tooth association requirement (`none`, `single_tooth`, `multi_tooth`, `surface_specific`).
  4. Click **Save Service**.
  5. *(v1.33, owner decision D2)* In **Billing settings** (`/admin/billing`), set *Maximum discount per invoice (%)* to cap the invoice discount staff may give (a number from 0 to 100; leave it empty for no cap) and save. The Owner and Admins may give more; anyone else is refused with a message naming the maximum. Who may give a discount at all is the *Invoices — Discount* grant in **Roles** (US-OWN-02).
  6. *(v1.35, owner decisions 2026-10-23)* In the same **Billing settings**, **Payment before the waiting room** (on by default for every clinic) makes a checked-in patient wait at the desk — *Awaiting payment* — until the consultation is paid (US-REC-04). **Amount due at check-in** (shown while the switch is on) chooses how much admits the patient: **Full patient share** (default — the whole patient share of the check-in invoice, the copay for an insured patient) or **Any payment**. Switch it off and a check-in goes straight to *Waiting* as before. Each save is recorded in the audit log.
  7. *(v1.37, owner 2026-10-23)* **Currency**: choose the clinic's currency from the list — the common ones (SAR, EGP, USD, AED, KWD, QAR, BHD, OMR, JOD, EUR, GBP) first, then every other currency by name — and **Save Changes**. It is used on invoices, receipts, reports and messages. Once the clinic has issued an invoice or recorded a payment the list is locked, with the reason under it, because the amounts already recorded are in the current currency.

---

### US-ADM-05: Clinical Catalog Customization
- **User Story:**
  > *As a Clinic Administrator, I want to manage ICD-10 diagnostic codes, symptoms, and signs in the bilingual clinical catalog.*
- **Permissions Required:** `clinical_catalog:write`
- **UI Route:** `/admin/clinical-catalog`
- **How to Do the Job (Step-by-Step):**
  1. Click **Clinical catalogue** in the sidebar (main section). The subtitle shows how many entries there are.
  2. Search with **Search the catalogue**; filter by **Kind** (*Diagnosis*, *Symptom*, *Sign*, *Chronic condition*) and by *Active* / *Inactive* / *All*.
  3. Click **Add entry**. Choose the **Kind**, enter the **Code** (e.g. `K05.21`), **Name (English)** and **Name (Arabic)**.
  4. Optionally add **Synonyms** (type, then **Add synonym**) and a **Chart mapping** (the tooth condition or status the finding puts on the dental chart).
  5. Click **Save Changes**.
  6. To change an entry: **Edit** on its row. **Deactivate** hides it from the doctors' search; **Reactivate** brings it back.
- **Expected Outcome & System Side Effects:**
  - Rows are marked *Seeded* or *Clinic*. A seeded entry keeps its code, English name and kind; only its Arabic name, synonyms and mapping change.
  - Nothing is deleted. There is no "pin" setting: the doctors' search offers the clinic's most used entries first by itself.

---

### US-ADM-06: Communication Templates & Automated Reminders Setup
- **User Story:**
  > *As a Clinic Administrator, I want to configure bilingual message templates and automated reminder triggers for WhatsApp and SMS.*
- **Permissions Required:** `message_templates:write`
- **UI Route:** `/admin/communication`
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration → Communication** (*Message templates and automatic messages*). One page, no tabs; the **Channels** card at the top shows each channel's state (WhatsApp set-up: US-ADM-11).
  2. **Templates**: click **New template**, or **Edit** on a row. Enter **Name**, **Type** (e.g. *Appointment reminder*, *Appointment confirmation*, *Follow-up*, *Payment reminder*, *General*, *Marketing — used by campaigns*), **Language** (*Arabic* / *English*) and **Channel** (*WhatsApp*, *SMS*, *E-mail*).
  3. Write the **Text**. Click a chip under **Placeholders** (e.g. *Patient name*, *Appointment date*, *Doctor name*, *Clinic name*) to insert `{{patient_name}}` and the like at the cursor. Check the **Sample preview**.
  4. Switch on **Default for automatic messages** if the automations should use it, then click **Save Changes**. The switch on each row turns a template on or off.
  5. **Automatic messages**: set the **Send window** (*From* / *To*, branch time) and the **Marketing window**.
  6. Each card — *Appointment confirmation*, *Reminder 24 hours before*, *Reminder 2 hours before*, *Invoice issued*, *Overdue payment*, *Follow-up date reached* — has an **On**/**Off** switch and **Channels, in order** (click a channel to add or remove it; arrows reorder). *Invoice issued* also has *Send after (minutes)*; *Overdue payment* has *Days after the due date*.
  7. Click **Save**.
- **Expected Outcome & System Side Effects:**
  - A card warns when a chosen channel is not set up or has no default template in a language.
  - Automatic messages go out only inside the send window; an automation outside the plan is shown but cannot be switched on.

---

### US-ADM-07: Patient Segmentation & Marketing Campaigns
- **User Story:**
  > *As a Clinic Administrator, I want to filter patient cohorts by clinical and demographic criteria and launch targeted WhatsApp campaigns with opt-out compliance.*
- **Permissions Required:** `segmentation:read`, `segmentation:write`
- **UI Route:** `/marketing/segments` and `/marketing/campaigns`
- **How to Do the Job (Step-by-Step):**
  1. Open **Marketing -> Patient Segments** (`/marketing/segments`).
  2. Click **+ New Segment Builder**:
     - Define criteria using the 17-field filter engine (e.g., *Age > 30*, *Last Visit > 6 months ago*, *Outstanding Balance = 0*, *Marketing Opt-in = true*).
     - View live cohort preview showing total matching patients and valid marketing phone count.
  3. Click **Save Segment** (e.g., *Overdue Hygiene Recall Patients*).
  4. Click **Create Campaign from Segment**:
     - Select approved WhatsApp marketing template.
     - Enforce automatic opt-out tag (*Reply STOP to unsubscribe*).
     - Run test dry-run to preview rendered messages.
  5. Click **Schedule & Launch Campaign**.
- **Expected Outcome & System Side Effects:**
  - BullMQ dispatcher paces delivery at 60 messages/minute.
  - Automatically respects the 1-marketing-message-per-patient-per-day restriction.

---

### US-ADM-08: Batch Patient Data Import & Migration
- **User Story:**
  > *As a Clinic Administrator, I want to import legacy patient spreadsheets with automatic column mapping, duplicate detection, and a 30-day undo safeguard.*
- **Permissions Required:** `patients:import`
- **UI Route:** `/patients/import` (**Patients** → **Import**)
- **How to Do the Job (Step-by-Step):**
  1. Open **Patients** from the sidebar and click **Import** at the top (Owner and Admin). The *Import patients* page opens.
  2. If you need one, download the **Excel template** or **CSV template**. *First Name*, *Last Name* and *Phone* are required.
  3. With several branches, choose the **Branch**.
  4. Choose the file in **Patient file** (`.csv` or `.xlsx`, up to 5 MB and 10,000 rows). Columns are matched by their English or Arabic headings — there is no mapping step.
  5. In **Preview**, read the counts *Ready*, *Incomplete*, *Possible duplicates*, *Refused* and the row groups. Tick **Import anyway** for a duplicate you want; **Download refused rows** to fix them.
  6. Click **Import {n} patients** (or **Discard**). A progress bar runs, then the result: created, skipped, refused, with **Open patients** and **Import another file**.
- **Expected Outcome & System Side Effects:**
  - **Import history** lists every import. **Undo** (within 30 days, once) removes the imported patients nobody has touched since; patients with activity are kept, with the reason.
  - A preview not imported within 24 hours is discarded. Columns not recognised are listed and ignored.
  - Imported patients get new file numbers (an old number in the *Previous File Number* column is kept on the file) and are counted apart from new registrations in the reports.

---

### US-ADM-09: System Audit Log & Forensic Inspection
- **User Story:**
  > *As a Clinic Administrator, I want to inspect the system audit trail to investigate data changes, sensitive record access, and login anomalies.*
- **Permissions Required:** `audit_logs:read`
- **UI Route:** `/admin/audit-logs`
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration -> Audit Log** (`/admin/audit-logs`).
  2. Filter by:
     - **Date Range**, **User / Staff Member**, **Resource** (`patients`, `appointments`, `invoices`, `dental_chart`), **Action** (`create`, `update`, `delete`, `download`).
  3. Click any audit row to inspect the **JSON Diff Inspector**:
     - Highlights exact `before` and `after` field values (passwords are strictly redacted).
     - Displays client IP address, User-Agent, and session token ID.

---

### US-ADM-10: Inviting Staff by E-mail
- **User Story:**
  > *As a Clinic Administrator (or Owner), I want to invite a team member by e-mail so that they set their own password and I never have to choose or share one.*
- **Permissions Required:** `users:write` (Owner, Admin)
- **UI Route:** `/admin/users` → **Invite by e-mail**; the invited person opens `/invite`
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration -> Users** and click **Invite by e-mail**.
  2. In *Invite a team member*, enter first name, last name and e-mail, choose the roles, and switch on **Is Provider (Doctor/Nurse)** for a doctor.
  3. Click **Send invitation**. The person appears in the list with the **Invited** badge.
  4. If the e-mail was lost or the link expired, click **Send again** on their row — the new link replaces the old one.
  5. The invited person opens the e-mailed link (`/invite`, *Join your clinic*), chooses a password and clicks **Set password and sign in**.
- **Expected Outcome & System Side Effects:**
  - The link is single use, valid 72 hours, in the clinic's language; a used, replaced or expired link says so and asks the clinic for a new invitation.
  - An invited person cannot sign in until they accept; accepting makes them *Active* and signs them in.
  - An invitation holds a plan seat (user limit, and provider limit for a provider); an invitation over the limit is refused with the plan message.
  - Deactivating the invited user cancels the link. An e-mail already on this clinic's list cannot be invited; a person who already has an account in another clinic is invited the same way and joins by signing in (US-ADM-13). Invitations, re-sends and acceptances are audited.

---

### US-ADM-11: Connecting the Clinic's WhatsApp Sender
- **User Story:**
  > *As a Clinic Administrator (or Owner), I want patient messages to leave from our own WhatsApp number so that patients recognise the clinic and no other clinic's identity is ever used.*
- **Permissions Required:** `message_templates:write` (Owner, Admin)
- **UI Route:** `/admin/communication` → **Sending channels** card
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration -> Communication** (`/admin/communication`).
  2. In **Sending channels**, read each channel's status — *Connected*, *Not connected*, *Needs attention*, *Disabled* or *Shared sender* — and its sender number or address. Credentials are never shown.
  3. If WhatsApp is not connected, click **Connect WhatsApp** and finish Meta's window (business account and number).
  4. If the button is not offered, the card says *To connect your own WhatsApp number, contact support*: the operator then enters it from the console (US-OPS-06). SMS and e-mail senders are always set up by the operator.
- **Expected Outcome & System Side Effects:**
  - WhatsApp shows *Connected* with the clinic's number; reminders and messages leave from it.
  - A channel that stops working shows *Needs attention* and messages are recorded as not sent — nothing ever falls back to another clinic's sender.
  - The onboarding checklist item *Connect WhatsApp or SMS* ticks itself (US-OWN-07).

---

### US-ADM-12: Recording Patients' Data Requests (PDPL)
- **User Story:**
  > *As a Clinic Administrator (or Owner), I want to record every request a patient makes about their personal data and follow it to its due date, so that the clinic answers on time under the Personal Data Protection Law (PDPL).*
- **Permissions Required:** `data_requests:read` to view, `data_requests:write` to record and update (Owner, Admin)
- **UI Route:** `/admin/data-requests` (Administration → **Data requests**)
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration -> Data requests** and click **Record a request**.
  2. Pick the **Patient** — or, when the person is not a registered patient, type the **Requester name**.
  3. Choose the **Type** — *Access*, *Correction*, *Erasure* or *Objection* — how it was received (**Received by**: *In person, Phone, E-mail, WhatsApp, Letter, Other*) and the date **Received**. For an erasure request, read the retention note. Save.
  4. Click **View** on a request to work on it: **Start working on it**, **Mark as completed** (it asks first — a completed request is closed for good), **Refuse** (a reason is required) or **Extend by 30 days** (once, with a reason). **History** lists every change.
  5. Filter the list by status and type, or tick **Overdue only**.
- **Expected Outcome & System Side Effects:**
  - Each request is due 30 days after it was received (dates follow the clinic's own calendar day, its time zone). In the last week the list shows *N days left*; after the due date, *Overdue*. The patient is named in the page's language.
  - Owners and Admins get a reminder 7 days before the due date and a notice when a request becomes overdue (US-SYS-13).
  - Recording a request changes no patient record: medical records are kept for the legal retention period, even when erasure is asked.
  - Every change is recorded in the audit log. Requests can still be recorded while the clinic is suspended or cancelled (in a cancelled clinic, by an Owner).

---

### US-ADM-13: Inviting Someone Who Already Has an Account
- **User Story:**
  > *As a Clinic Administrator (or Owner), I want to add a doctor who already works in another clinic by inviting the e-mail they already use, so that they join us with the account they have and never get a second one.*
- **Permissions Required:** `users:write` (Owner, Admin)
- **UI Route:** `/admin/users` → **Invite by e-mail**
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration -> Users** and click **Invite by e-mail**.
  2. Enter the name and the e-mail the person already uses, choose the roles (and **Is Provider (Doctor/Nurse)** for a doctor) and click **Send invitation**. The person appears with the **Invited** badge.
  3. The person receives *You are invited to join <clinic>*, which tells them they already have an account and should sign in with their usual password to join (US-ALL-08). **Send again** works as for any invitation.
  4. When they accept, their row becomes *Active*.
- **Expected Outcome & System Side Effects:**
  - Do not use **+ Add User** for such a person: creating them directly is refused — *A person with this e-mail already has an account. Invite them instead — they join with their own password.* A clinic never sets the password of a person who already has one.
  - An e-mail already on this clinic's list (in any state) is refused — *A user with this email already exists*.
  - The invitation holds a plan seat like any other (US-ADM-10). If the link expires or you deactivate the invited row, the invitation is gone; the person's account and their other clinics are untouched.
  - The roles, branch, names and photo you give the person are your clinic's alone. Their other clinic sees none of your data, and you see none of theirs.

---

### US-ADM-14: Staff Who Also Work in Another Clinic
- **User Story:**
  > *As a Clinic Administrator (or Owner), I want to know what I may change for a team member who also works in another clinic, so that our clinic never weakens their account in the other one.*
- **Permissions Required:** `users:write` (Owner, Admin)
- **UI Route:** `/admin/users`
- **How to Do the Job (Step-by-Step):**
  1. Manage the person as usual: roles, branch, names, phone, the provider switch and **Deactivate** — all for your clinic only.
  2. Their e-mail, their password and **Reset second factor** are refused for a person who also works in another clinic, each with a message:
     - E-mail: *This person also works in another clinic. They change their sign-in e-mail themselves from My profile.*
     - Password: *This person also works in another clinic. They change their own password.*
     - Second factor: *This person also works in another clinic, so only platform support can reset their second factor.*
  3. Point the person to **My profile** (US-ALL-09), **Change password** or **Forgot password?** (US-ALL-10), or to platform support for a lost authenticator (US-OPS-27).
- **Expected Outcome & System Side Effects:**
  - Deactivating the person ends their access to your clinic only; they still sign in to their other clinics.
  - For a person who works only in your clinic, everything stays as before (US-ADM-01, US-OWN-06), including the rule that only an Owner changes another Owner's account.

---

### US-ADM-15: Managing the Clinic's Text Suggestions
- **User Story:**
  > *As a Clinic Administrator (or Owner), I want to keep the ready sentences everyone in the clinic can insert into long text fields, so that notes, reasons and messages are written the clinic's way in one click.*
- **Permissions Required:** `text_suggestions:write` (Owner, Admin)
- **UI Route:** `/admin/text-suggestions` (**Administration → Text suggestions**)
- **How to Do the Job (Step-by-Step):**
  1. Choose the **Kind of field** (chief complaint, clinical notes, examination notes, follow-up notes, procedure notes, treatment plan notes, intake note, appointment notes, cancellation reasons, periodontal notes, skin notes, document descriptions, message text, billing notes and reasons) and the **Language** (Arabic or English).
  2. The table lists that list in the order users see it. **Add suggestion** opens a short form: kind of field, language, **Title** (at most 80 characters, shown in the list) and **Text** (at most 2,000 characters, what is inserted).
  3. **Edit** changes the wording; **Move up** / **Move down** change the order; the **Offered** switch takes a sentence out of the list without deleting it; **Delete** removes it after a confirmation.
- **Expected Outcome & System Side Effects:**
  - A new clinic starts with a bilingual starter set (6–8 sentences per kind of field and language); a sentence you edit, switch off or delete is never brought back by an update.
  - Everyone's personal suggestions (US-ALL-11) stay private and are not listed here.
  - Every add, edit, reorder, switch and delete is in the audit log (*Text suggestion*).

### US-ADM-16: Keeping the Clinic's Drug List
- **User Story:**
  > *As a Clinic Administrator (or Owner), I want to keep the list of drugs our doctors prescribe from, with their usual doses and safety details, so that prescribing is quick and the warnings are right.*
- **Permissions Required:** `drug_catalog:write` (Owner, Admin)
- **UI Route:** `/admin/drugs` (**Administration → Drug list**)
- **How to Do the Job (Step-by-Step):**
  1. Search the list or filter **Active** / **Switched off** / **All**. A dental clinic starts with about 30 *Starter* drugs.
  2. **Add drug**: generic name (English) and Arabic name, brand names (search only, never printed), form, strength (and mg per unit for the dose checks), route, the **Usual dose** (dose, unit, frequency, days, directions in both languages), **Adult maximum a day**, **Minimum age**, **In pregnancy**, **Safety classes**.
  3. **Edit**: a *Starter* drug keeps its generic name, form, strength and route; its usual dose, directions and limits can be changed.
  4. **Switch off** takes a drug out of the prescribers' list (it is never deleted; issued prescriptions keep their copy); **Switch on** brings it back.
- **Expected Outcome & System Side Effects:**
  - The starter list, its doses and the safety checks are a draft until a clinician of the clinic reviews them (notice on the page).
  - A controlled drug is never offered to prescribers. Every add, edit and switch is in the audit log.
  - The licence numbers printed on prescriptions are edited in **Administration → Users** (staff details: licence, specialty) and **Administration → Organisation** (the clinic's licence and the paper size A5 / A4).

### US-ADM-17: Keeping the Clinic's Prescription Sets
- **User Story:**
  > *As a Clinic Administrator (or Owner), I want to keep the clinic's ready prescription sets, so that every doctor prescribes the clinic's usual combinations in one click.*
- **Permissions Required:** `drug_catalog:write` (Owner, Admin)
- **UI Route:** `/admin/prescription-sets` (**Administration → Prescription sets**)
- **How to Do the Job (Step-by-Step):**
  1. A dental clinic starts with six *Starter* sets: *After extraction*, *Dental abscess*, *Dental abscess — penicillin allergy*, *Pericoronitis*, *Dry socket*, *Child — after extraction*.
  2. **Add set**: names (Arabic, English), the diagnosis codes it is for (e.g. *K04.7* — a visit with that diagnosis shows it first; *K04* covers every code that starts with it), and up to 10 drugs of the clinic's list with their dose, how often and days (left empty: the drug's usual dose); a children's line may carry its mg/kg.
  3. **Edit**, reorder, **Switch off** / **Switch on**, or **Delete** a set (deleted sets are kept in the record, hidden).
- **Expected Outcome & System Side Effects:**
  - Doctors see the clinic's sets after their own; a doctor's personal sets are never listed here.
  - A starter set you change or delete is never put back by a later release.
  - The starter sets are a draft until a clinician of the clinic reviews them. Every add, edit and delete is in the audit log.

---

## 8. Persona 6: Clinic Owner / Medical Director

**Role Slug:** `owner`  
**Primary Mission:** Exercise complete strategic, clinical, and financial governance, customize RBAC permissions, manage high-stakes compliance, and oversee multi-branch profitability.

---

### US-OWN-01: Organization Identity & Legal Setup
- **User Story:**
  > *As a Clinic Owner, I want to set the organization's name, contact details, logo, patient numbering and clinic-wide options so that every screen and billing document shows the clinic correctly.*
- **Permissions Required:** `organization:read` to open the page (Owner, Admin); `organization:write` to save (Owner)
- **UI Route:** `/admin/org`
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration -> Settings** (`/admin/org`, page *Organization Settings*).
  2. In the **Logo** card, click **Upload logo** (or **Replace logo**) — JPEG or PNG, at most 2 MB. It shows in the top bar for everyone and on the letterhead of billing documents.
  3. In the form, update:
     - **Organization Name**, **Email Address** and **Phone**.
     - **Patient number prefix** (1–5 uppercase letters or digits, e.g., `P-`).
     - **Follow-up window (days)** (1–365): a visit counts as a follow-up when the patient saw the same doctor for a new consultation within this many days.
     - **Free follow-ups in the window** *(v1.50)* (1–20, empty = no limit): after this many review visits without a service, the next visit is a new consultation with its fee and starts a new window; treatment sessions never count. A clinic created from v1.50 on starts with 1; a clinic that existed before has no limit until you choose (the *Finish setup* card recommends it). Exceptions stay a 100 % discount or *Mark no charge*.
     - The **Allow voice dictation** switch.
     - The **Require two-step sign-in for everyone** switch: every staff member must set up an authenticator before their next sign-in (Owners and Admins always need one — US-OWN-06).
  4. Click **Save Changes**.
- **Expected Outcome & System Side Effects:**
  - The tax number and the currency are not on this page: **Billing settings** (`/admin/billing`) shows them (read-only), and billing documents print the tax number in their letterhead.
  - *(v1.23)* The clinic's specialties, plan and status are set by the platform (operator console) and cannot be changed here.

---

### US-OWN-02: Role-Based Access Control (RBAC) Customization
- **User Story:**
  > *As a Clinic Owner, I want to customize the permissions matrix for system and custom roles so that security boundaries match my clinic's operational hierarchy.*
- **Permissions Required:** `roles:write`
- **UI Route:** `/admin/roles`
- **How to Do the Job (Step-by-Step):**
  1. Navigate to **Administration -> Roles & Permissions** (`/admin/roles`).
  2. Select the target role (e.g., `Doctor`, `Receptionist`, or click **+ Add Custom Role**).
  3. In the Resource × Action matrix, check or uncheck granular permissions:
     - Set scopes: `all`, `own`, `summary`, or `financial`.
  4. Safeguard: The Owner role itself cannot be modified or restricted.
  5. Click **Save Permission Matrix**.
- **Expected Outcome & System Side Effects:**
  - Changes synchronised to database; active user sessions immediately enforce updated authorization rules on their next API request.
  - *(v1.23)* A grant works only when the clinic's plan includes the module of that resource: a module that is off hides its menus, tabs and buttons, while records of a record module stay readable (US-OWN-08).
  - *(v1.33, owner decision D2)* **Invoices — Discount** is its own grant (row *Invoices*, action *Discount*), held by the Owner, Admin and Accountant by default and switchable per role: tick it for the Receptionist role to let reception give a discount at payment (US-REC-09). Without it the discount fields are hidden and a changed discount is refused; discounts the doctor recorded on the visit's procedures are kept. The size of a discount is capped by *Maximum discount per invoice (%)* in **Billing settings** (US-ADM-04).

---

### US-OWN-03: Reopening Completed Periodontal Examinations
- **User Story:**
  > *As a Clinic Owner or Medical Director, I want to reopen a locked periodontal exam if a clinical documentation correction is legally justified.*
- **Permissions Required:** `perio_chart:reopen`
- **UI Route:** `/patients/:patientId/perio/:examId`
- **How to Do the Job (Step-by-Step):**
  1. Open the completed, locked Periodontal Exam.
  2. Notice that regular clinicians only see a read-only view. As Owner/Admin, the **Reopen exam** button is shown.
  3. Click **Reopen exam** and confirm *Reopen this exam for editing?* (there is no reason to type).
  4. The exam transitions from `Completed` back to `Draft`.
- **Expected Outcome & System Side Effects:**
  - Status reverted to `Draft`.
  - The reopening is recorded in the audit log with the user who did it; the previous summary stays in the audit trail.

---

### US-OWN-04: Executive Business Intelligence & Clinic Analytics
- **User Story:**
  > *As a Clinic Owner, I want an executive dashboard displaying total clinic revenue, collection efficiency, who is in the chair now, and patient acquisition sources.*
- **Permissions Required:** `reports:read` (scope: `all`)
- **UI Route:** `/dashboard` and `/reports`
- **How to Do the Job (Step-by-Step):**
  1. Open the **Executive Dashboard** (`/dashboard`).
  2. Inspect high-level KPIs:
     - Today's Appointments & Completion Rate.
     - Net Billed Revenue vs. Cash Collected.
     - New Patient Acquisition vs. Returning Patients.
  3. Open **Reports** (`/reports`): the **Revenue** tab shows what each provider produced (**By doctor**) and what each service brought in (**By service**), and the **Patients** tab shows **Where patients come from**. In a clinic with several branches, the **Branch** filter shows one branch at a time.
  > Gap (audit 2026-10-25): there is no chair-occupancy figure (the dashboard only counts patients *In chair* now) and no side-by-side branch comparison or provider ranking; branches are compared by changing the **Branch** filter.

---

### US-OWN-05: Cohort Data Export & Clinical Governance
- **User Story:**
  > *As a Clinic Owner, I want to export full clinic clinical cohorts for accreditation, research, or clinical quality assurance.*
- **Permissions Required:** `clinical_data:export_cohort`
- **UI Route:** `/admin/clinical-export`
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration → Clinical data export** (page *Export clinical data*).
  2. Choose the **Data set**: *Chart*, *Perio* or *Stability report*.
  3. For *Perio* or *Stability report*, optionally choose the **Exam type** (*Every type* by default).
  4. Set the dates **From** and **To** (the clinic's calendar days).
  5. Choose the **Format**: *JSON*, *CSV* or *Excel (.xlsx)*.
  6. Click **Export**; the file downloads.
- **Expected Outcome & System Side Effects:**
  - The export is always anonymised: patients appear only as an anonymous token (one per patient inside one file; a new file gets new tokens), with the birth year and the gender.
  - *Chart*: one row per condition diagnosed and per procedure performed in the dates, with the tooth, name, severity, surfaces, status and month. *Perio*: one row per probing site of the exams dated in the range (exam type, month, tooth, mobility, site, probing depth, recession, bleeding). *Stability report*: one row per exam, with the figures stored when it was completed.
  - There is no age-group or diagnosis filter, and no FHIR for a cohort (FHIR is per patient — US-DOC-11). Each export is recorded in the audit log.

---

### US-OWN-06: Two-Step Sign-In (Second Factor)
- **User Story:**
  > *As a Clinic Owner, I want every Owner and Admin — and, if I choose, every staff member — to confirm sign-in with an authenticator code, so that a stolen password alone never opens patient records.*
- **Permissions Required:** one's own factor is self-service (any signed-in user); `organization:write` (Owner) for *Require two-step sign-in for everyone*; `users:write` (Owner, Admin) for *Reset second factor*
- **UI Route:** `/login` (code step), `/factor-setup`, user menu → **Two-step sign-in**, `/admin/org`, `/admin/users`
- **How to Do the Job (Step-by-Step):**
  1. First sign-in as an Owner or Admin without a factor: after the password the app opens **Set up your authenticator** (`/factor-setup`). Scan the QR code with an authenticator app (or type the key), enter the 6-digit code and click **Confirm and continue**.
  2. Save the ten **Recovery codes**, shown only once (**Copy** or **Download**), then click **I saved these codes**.
  3. Every later sign-in: after the password, **Enter your code** and click **Verify and sign in** — or **Use a recovery code** if the phone is lost (each code works once).
  4. Any other staff member can turn it on from the user menu → **Two-step sign-in** → **Turn on**. The same dialog gives **New recovery codes**, and **Turn off** when it is not required.
  5. Owner only: **Settings** (`/admin/org`) → **Require two-step sign-in for everyone**.
  6. When someone loses their authenticator, an Owner or Admin opens **Users** and clicks **Reset second factor** on that row (the *Two-step* column shows who has one). An Owner with no other Owner asks platform support, who resets it from the console after checking who is asking (US-OPS-07). *(v1.31)* For a person who also works in another clinic, the reset is refused here; platform support resets it (US-ADM-14, US-OPS-27).
- **Expected Outcome & System Side Effects:**
  - Required for Owners and Admins on every plan, trials included; a required factor cannot be turned off. There is no "remember this device".
  - *(v1.31)* The authenticator belongs to the person: one authenticator for all the clinics they work in, while each clinic decides whether to ask for it for their role there (US-ALL-10).
  - Wrong codes count toward the normal sign-in lockout. A failed code, using a recovery code, new codes, turning it off and a reset each e-mail the user.
  - A password reset does not open a session for a user with a factor until a code is given.

---

### US-OWN-07: Onboarding Checklist on the Dashboard
- **User Story:**
  > *As the Owner of a new clinic, I want a short checklist on my dashboard that takes me to each setup screen so that I reach my first appointment fast.*
- **Permissions Required:** `organization:read` (Owner, Admin)
- **UI Route:** `/dashboard` → **Get your clinic ready** card
- **How to Do the Job (Step-by-Step):**
  1. Open the **Dashboard**. The **Get your clinic ready** card shows how many steps are done (e.g. *3 of 9 done*).
  2. Steps: *Clinic profile — logo or VAT number · Working hours · Rooms or chairs · Services and prices · Invite your staff · Billing settings · Connect WhatsApp or SMS (optional) · Register your first patient · Book your first appointment*.
  3. Click a step to open the screen where it is done; when you come back, it is ticked by itself.
  4. Once every required step is done, click **Hide**.
- **Expected Outcome & System Side Effects:**
  - Steps are computed from the clinic's own data (services: one added, renamed or priced differently from the starting list; staff: another member, active or invited).
  - The first appointment booked in the clinic records the minutes since sign-up, shown in the platform funnel (US-OPS-12).
  - A hidden checklist stays hidden.

---

### US-OWN-08: Plan and Usage Page
- **User Story:**
  > *As a Clinic Owner or Admin, I want to see what our plan includes and how much of each limit we use, so that we are never surprised by a refusal.*
- **Permissions Required:** `plan:read` (Owner, Admin)
- **UI Route:** `/admin/plan` (Administration → **Plan and usage**)
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration -> Plan and usage**.
  2. **Plan** card: the plan's name and, during a trial, the days left.
  3. **Limits** card: active users, providers, active branches, messages this month, stored files and images — each as "used of allowed" with a bar, marked *Near the limit* at 80 % and *Limit reached* at 100 %. **Raised limits** granted by the operator show their end date.
  4. **Modules** card: *Included*, *Read only* (existing records stay visible, changes are off) and *Not included*.
  5. **Change your plan** card: the support contact. (An Owner on a card subscription changes plan on the Subscription page — US-OWN-13.)
- **Expected Outcome & System Side Effects:**
  - Creating beyond a limit (user, provider, branch, message, storage) is refused with *Your plan allows X for Y and you have Z* and the way to upgrade; nothing that exists is removed after a downgrade.
  - Owners are notified once a month when a limit reaches 80 % and 100 %.
  - Appointment reminders through the clinic's own WhatsApp are counted at the message limit but never blocked.

---

### US-OWN-09: Support Access & Support Session Approval
- **User Story:**
  > *As a Clinic Owner, I want to decide when the platform's support team may look inside my clinic, approve any session that can change data, and see every session afterwards.*
- **Permissions Required:** `support_access:read`, `support_access:manage` (Owner only)
- **UI Route:** `/admin/support-access` (Administration → **Support access**)
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration -> Support access**.
  2. Choose the **Support access** setting:
     - **Allowed, with notice** (default) — read-only sessions start at once and the Owners are told; sessions that can change data always wait for approval.
     - **Ask me first** — every session waits until an Owner approves it.
     - **Off** — no session can start, and any session in progress ends now.
  3. When support asks (a bell notification and an e-mail arrive), find the row marked *Waiting for approval* under **Support sessions** and click **Approve** or **Decline**. An unanswered request expires after 30 minutes.
  4. Click **End session** at any time to stop an active session; **View activity** opens its audit entries.
- **Expected Outcome & System Side Effects:**
  - Each row shows the support person, the staff member they act as, the mode (read-only / full access), ticket and reason, status and times.
  - Even a full session can never change passwords, users, roles, second factors or channels, export data or run campaigns, and it never acts as an Owner.
  - Every request of a session is written to the clinic audit log with the operator's name, and to the platform audit log.

---

### US-OWN-10: Subscribing to a Plan (Trial Conversion)
- **User Story:**
  > *As the Owner of a trial clinic, I want to choose a plan and pay by card on a secure payment page, so that the clinic keeps working after the trial.*
- **Permissions Required:** `subscription:read`, `subscription:manage` (Owner only)
- **UI Route:** `/admin/subscription` (Administration → **Subscription**, the user menu → **Subscription**, or **Choose a plan** on the trial banner)
- **How to Do the Job (Step-by-Step):**
  1. Open **Subscription**. *Your subscription* says *You are on a free trial — n days left*.
  2. Under **Choose a plan**, pick the **Billing cycle** (*Monthly* / *Yearly*) and a plan; each price shows its VAT (15 %).
  3. Click **Subscribe**. You leave the app for the payment provider's own page — card details are never typed into the clinic app.
  4. Pay. *Sandbox phase* (until the real gateway is chosen — decision D7): the test page has one button per test card, e.g. Visa •••• 4242 or mada •••• 5000 succeed, Mastercard •••• 0002 is declined.
  5. Back in the app the page shows *Confirming your payment with the payment provider…*, then *Payment received — thank you. Your subscription is active.*
- **Expected Outcome & System Side Effects:**
  - The clinic becomes **Active** on that plan only after the gateway confirms the payment server-to-server (returning to the app is never proof); the period starts on the payment date.
  - A paid tax invoice is listed (US-OWN-12); the saved card shows only brand, last four digits and expiry.
  - A declined payment changes nothing and says *The payment was declined. Please try again or use another card.*
  - The same flow re-activates a past-due clinic or one suspended after its trial ended. If online payment is off, the page says *Online payment is not available right now* (bank transfer is arranged by the operator — US-OPS-19).
  - Admins and other roles do not see the Subscription page.

---

### US-OWN-11: Paying a Failed Payment & Replacing the Card
- **User Story:**
  > *As a Clinic Owner, I want to pay at once when a renewal fails, and to replace an expiring or declined card, so that the clinic never becomes read-only.*
- **Permissions Required:** `subscription:manage` (Owner only)
- **UI Route:** `/admin/subscription` (also **Pay now** on the past-due banner, and the link in the bell / e-mail)
- **How to Do the Job (Step-by-Step):**
  1. When a renewal fails you get a bell notification and an e-mail with **Pay now**; the past-due banner also links here.
  2. On **Subscription**, *Your subscription* shows *Payment overdue* with the next retry date and the date the clinic becomes read-only (14 days after the first failure).
  3. Click **Pay now — amount** and pay on the payment page.
  4. To change the card: in **Payment method**, click **Replace card** (or **Add a card**) and save the new card on the payment page — *Your new card was saved.* appears.
- **Expected Outcome & System Side Effects:**
  - Paying the open invoice makes the subscription and the clinic **Active** at once; the period dates do not move.
  - A new card on a past-due subscription is charged at once.
  - A hard decline (expired, lost or stolen card, closed account) stops the automatic retries; the page asks for a new card or **Pay now**.
  - If 14 days pass unpaid, the clinic becomes read-only (suspended) — everything stays readable and exportable, nothing is deleted — and paying restores full access at once.
  - Owners are reminded 30 and 7 days before the saved card expires.

---

### US-OWN-12: Subscription Invoices (PDF with QR Code)
- **User Story:**
  > *As a Clinic Owner, I want every invoice the platform issues to my clinic as a bilingual tax invoice with its QR code, so that my accountant can file it.*
- **Permissions Required:** `subscription:read` (Owner only)
- **UI Route:** `/admin/subscription` → **Invoices**
- **How to Do the Job (Step-by-Step):**
  1. Open **Subscription** and scroll to **Invoices** (newest first): number, date, total and status (*Unpaid*, *Paid*, *Void*).
  2. Click **PDF** on a row to download it.
- **Expected Outcome & System Side Effects:**
  - The PDF shows the seller and the buyer (the clinic's legal name, VAT number and address), the lines, subtotal, VAT 15 %, the total in SAR and the ZATCA QR code; numbers look like `PINV-YYYY-NNNNN`.
  - A clinic with a VAT number gets a *standard* tax invoice, downloadable only once it is cleared (*Being cleared* until then); without one, a *simplified* invoice, available at once.
  - Until the platform's ZATCA onboarding is done, clearance and reporting go through a sandbox provider.

---

### US-OWN-13: Changing Plan, Cancelling or Resuming the Subscription
- **User Story:**
  > *As a Clinic Owner, I want to upgrade, downgrade or switch the billing cycle myself, and to cancel or undo a cancellation, without calling the platform.*
- **Permissions Required:** `subscription:manage` (Owner only)
- **UI Route:** `/admin/subscription`
- **How to Do the Job (Step-by-Step):**
  1. On an active card subscription, click **Change plan** and pick the plan and **Billing cycle**.
  2. A higher plan: the dialog says *Applies now. Your saved card is charged … for the rest of this period* — click **Upgrade now**.
  3. A lower plan or a cycle change: *Applies at your next renewal. Nothing is charged now* — click **Change at renewal**. If the clinic already uses more than the new plan allows, the dialog lists each limit that is over (nothing is removed; new records beyond the limit are refused after the change).
  4. A scheduled change shows as *Changes to … on …*; click **Keep my current plan** to withdraw it.
  5. To cancel: click **Cancel subscription**, then **Cancel at period end** (or **Keep subscription**). Until the end date, **Keep my subscription** undoes it.
- **Expected Outcome & System Side Effects:**
  - Upgrade: a prorated charge for the days left (VAT included); if the card is declined, nothing changes.
  - At the period end a cancelled subscription is not charged and the clinic becomes **cancelled**: Owners keep read-only access and export, nothing is deleted. Choosing a plan and paying again re-activates it.
  - Bank-transfer subscriptions are changed by the operator (US-OPS-17).

---

### US-OWN-14: Exporting All of the Clinic's Data
- **User Story:**
  > *As a Clinic Owner, I want to download a full copy of everything the clinic stores, so that our records are never locked in and can leave with us if we leave the platform.*
- **Permissions Required:** `tenant_data:export` (Owner only)
- **UI Route:** `/admin/clinic-data` (Administration → **Clinic data**)
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration -> Clinic data**.
  2. Click **Export everything**. The export is prepared in the background; the **Exports** list shows its status — *Queued*, then *Preparing* with a progress bar, then *Ready*.
  3. When it is ready you get a bell notice and an e-mail (you can leave the page meanwhile).
  4. Click **Download** on the row. A single-use link, valid 5 minutes, downloads the archive (`.tar.gz`).
- **Expected Outcome & System Side Effects:**
  - The archive holds every table of the clinic's records as JSON and CSV, every stored file (X-rays, documents, logos) and a manifest with the counts. Secrets — passwords, second-factor secrets and the like — are never included.
  - One export at a time, at most 3 requests in 24 hours. An export can be downloaded for 24 hours (then it shows *Expired*); its archive is removed after 7 days.
  - Every request and every download is recorded in the audit log.
  - Still possible while the clinic is suspended or cancelled (Owners can still sign in to a cancelled clinic). An export the platform started for you shows *Requested by the platform* (US-OPS-22).

---

### US-OWN-15: Confirming or Withdrawing a Scheduled Deletion
- **User Story:**
  > *As the Owner of a cancelled clinic, I want the clinic's data deleted only after I have confirmed it and kept a copy, so that nothing is lost by mistake and nothing is kept longer than needed.*
- **Permissions Required:** `tenant_data:delete_confirm` (Owner only)
- **UI Route:** `/admin/clinic-data` → **Deletion of the clinic** card
- **How to Do the Job (Step-by-Step):**
  1. Only a cancelled clinic can be deleted. After the retention period (90 days after cancellation — placeholder), the platform owner may schedule the deletion (US-OPS-23); you receive a notice in the bell and by e-mail.
  2. Open **Clinic data**. The **Deletion of the clinic** card shows the day chosen.
  3. Take a copy first: **Export everything** and download it (US-OWN-14) — or tick **The clinic keeps its records elsewhere**.
  4. Type the clinic's address name (shown in the card) and click **Confirm deletion**.
  5. Until the deletion runs, **Withdraw confirmation** stops it again.
- **Expected Outcome & System Side Effects:**
  - The deletion never runs without an Owner's confirmation. Owners are reminded 30, 7 and 1 days before the day, each time with the offer of a final export.
  - Reactivating the clinic (choosing a plan and paying, or a reactivation by the platform) cancels the deletion — until it starts. While it runs, the clinic stays cancelled: nothing can be changed (exports, payments and data requests are refused) and it cannot be reactivated.
  - When it runs, every patient, record and file is removed for good; staff accounts are anonymised and can no longer sign in; the clinic is kept only as a *Deleted clinic* record with its audit history. Nobody can sign in afterwards. *(v1.31)* A staff member who also works in another clinic keeps their sign-in there; only their place in the deleted clinic is anonymised.
  - Confirming and withdrawing are recorded in the audit log, and so are the start and the end of the deletion (with its counts).

---

### US-OWN-16: The Clinic's Address Name
- **User Story:**
  > *As a Clinic Owner, I want to choose the address my team uses to reach the clinic, so that it is easy to remember and carries our clinic's name.*
- **Permissions Required:** `domains:write` to change (Owner); `domains:read` to view (Owner, Admin)
- **UI Route:** `/admin/address` (Administration → **Address and domains**)
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration -> Address and domains**. The **Address name** card shows *Your clinic is reached at …* — `https://<name>.<base domain>` when clinic addresses are turned on (otherwise the clinic uses the main address and the name is kept for later).
  2. Type the new **Address name**: 3–40 lower-case letters, digits or hyphens. The hint shows the address it will give.
  3. Click **Change address** (or press Enter), read the confirmation — the old name can never be used again, not even by this clinic — and click **Change address** in it.
- **Expected Outcome & System Side Effects:**
  - The name can change at most once a day; reserved words and names used before (by any clinic) are refused — also when a clinic signs up or is created from the console.
  - The old address keeps working and leads to the new one; it is never given to another clinic. Former names are listed on the card.
  - The sign-in page on the clinic's address shows the clinic's name and logo (US-ALL-04). E-mails from the clinic (password reset, invitations) link to the clinic's address.
  - Every change is recorded in the audit log.

---

### US-OWN-17: Using Your Own Domain
- **User Story:**
  > *As a Clinic Owner, I want my team to reach the clinic on our own domain (for example app.yourclinic.com), so that the clinic's brand is the one everyone sees.*
- **Permissions Required:** `domains:write` (Owner), and a plan that includes custom domains (placeholder: the Enterprise plan)
- **UI Route:** `/admin/address` → **Your own domains** card
- **How to Do the Job (Step-by-Step):**
  1. Open **Address and domains** and find **Your own domains**.
  2. Type the domain (e.g. `app.yourclinic.com`) and click **Add domain**. It shows as *Waiting for verification*.
  3. At your domain provider, create the two DNS records shown on the row: a TXT record `_clinic-verify.<host>` holding the token, and a CNAME pointing to the service.
  4. Click **Verify**. Once the records are found, the status becomes *Active*.
- **Expected Outcome & System Side Effects:**
  - A certificate is obtained automatically on the first visit; there is nothing to upload (US-SYS-14).
  - The domain is checked every day. If its record disappears three days in a row, it is turned off (*Turned off — record missing*) and the Owners are told.
  - **Remove** asks first, then stops using the domain at once; using it again means adding it again and verifying a new record. A domain belongs to one clinic only.
  - Without the module in the plan, the card explains that custom domains are not included (US-OWN-08), and a domain added earlier cannot be verified. Adding, verifying, removing and the daily check's changes are recorded in the audit log.

---

### US-OWN-18: Finishing the Clinic's Setup Before Work *(v1.47)*
- **User Story:**
  > *As a Clinic Owner (or Admin), I want the system to tell me what must be set before the clinic can work — and to refuse only what needs a missing setting, with a link to fix it — so that no patient is ever seen for free by mistake.*
- **Permissions Required:** `organization:read` to see the list (Owner, Admin); fixing uses `services:write` (fees, billing settings), `branches:write` (hours), `users:write` (*I treat patients myself*, *Add a doctor*)
- **UI Route:** the dashboard's **Finish setting up your clinic** card; the bar over every other screen links to it
- **How to Do the Job (Step-by-Step):**
  1. Read the bar: *Your clinic is not ready — N required steps are left*. Click **Finish setup**.
  2. **Who treats patients** — if you treat patients yourself, click **I treat patients myself** (one click); otherwise **Add a doctor**. (Sign-up and the console's *New clinic* already ask *Do you also treat patients?*.)
  3. **Each doctor's consultation fees** — the card names every doctor without a fee (invited ones too); each name opens **Billing settings** on that doctor's row. Choose the clinic's defaults or the doctor's own fees. **0 means free**; an empty box stays *Not set*.
  4. **Billing settings** — press **Save** once, even without changes.
  5. **Working hours** — every branch named without hours opens **Branch settings**.
  6. Each step ticks itself. Once the steps needed before work are done the bar disappears; **Hide** removes the card.
- **Expected Outcome & System Side Effects:**
  - Until a doctor's fee is chosen and while the clinic collects the fee before the waiting room, that doctor's check-in, walk-in check-in, walk-in visit and check-in invoice are refused with the message *… consultation fee is not set yet* and **Fix it** (a receptionist reads *Ask an owner or an admin*); the Today card says *Fee not set* instead of *Check in*. Everything else works.
  - No invoice is issued before the billing settings were saved once; a visit's invoice whose consultation fee is not set waits until it is chosen (then **Refresh** adds the consultation).
  - A step undone later (a new doctor without fees) brings the card and the bar back. An existing clinic whose default fee was 0 is asked once after the upgrade.

---

## 9. Persona 7: Patient (Patient Journey & Experience)

**Persona:** The Patient / Client  
**Primary Mission:** Receive timely notifications, arrive prepared for care, understand treatment proposals, give informed consent, and maintain transparent visibility into billing and follow-ups.

---

### US-PAT-01: Appointment Confirmation & Pre-Visit Notice
- **User Story:**
  > *As a Patient, I want to receive an immediate confirmation on WhatsApp when my appointment is booked so that I have the date, time, and doctor's details on my phone.*
- **Channel:** Automated WhatsApp message via Meta Cloud API
- **Patient Experience Flow:**
  1. Patient calls or books an appointment.
  2. Within about a minute (inside the clinic's sending window), patient receives a WhatsApp notification (the clinic's default wording; the clinic may edit it):
     > *"Hello [First name], your appointment at [Clinic] with [Doctor] is confirmed for [Date] at [Time]. To change it, please call us on [Branch phone]."*
  3. The patient changes or cancels by calling the clinic; replying to the message does not confirm, move or cancel the appointment. Staff mark it *Confirmed* with **Confirm** in the appointment dialog.
  > Gap (audit 2026-10-25): replying *Yes* or tapping a quick-reply button does nothing — the only incoming message the system reads is a STOP reply (US-PAT-05) — and the message carries no address or location link.

---

### US-PAT-02: WhatsApp 24-Hour & 2-Hour Arrival Reminders
- **User Story:**
  > *As a Patient, I want reminder messages 24 hours and 2 hours before my appointment so that I don't forget my visit or arrive late.*
- **Channel:** Automated scheduled WhatsApp trigger
- **Patient Experience Flow:**
  1. At 24 hours prior: Patient receives reminder with preparation instructions (e.g., *Please arrive 10 minutes early; bring your ID and list of medications*).
  2. At 2 hours prior: Final alert with live GPS clinic navigation pin.
  3. *(v1.22)* The reminder comes from the clinic's own connected sender (or the platform's shared sender when the operator sets it), never from another clinic's; while the clinic is suspended, reminders are paused.

---

### US-PAT-03: Digital Treatment Plan Proposal Review
- **User Story:**
  > *As a Patient, I want to review my dental treatment plan, tooth diagram, and estimated costs with my doctor so that I can make an informed decision before giving my consent.*
- **Channel:** In the clinic, on the doctor's screen — nothing is sent to the patient
- **Patient Experience Flow:**
  1. The doctor opens the plan (`/treatment-plans/:id`) and clicks **Present**.
  2. The patient sees each **Phase** with its procedures — **Tooth number**, **Unit price**, **Discount**, **Final price** — and the plan's **Estimated total**, **Plan discount** and **Final total**.
  3. To see the teeth, the doctor opens the patient file's **Chart** tab and sets **Work view** to *Planned* or *Both*: the presented plan's teeth show as planned work.
  4. The patient agrees verbally, or signs a paper acceptance form; staff record this in the *Accept plan* dialog (*Verbal* / *Signed*) and, for a signed form, upload its scan as the **Signed form file**, which is filed in the patient's documents as *Signed acceptance form {plan number}* (US-DOC-09). There is no tablet or on-screen signature.
  5. The plan page shows no payment options and has no print or PDF; the patient takes nothing home from it.

---

### US-PAT-04: Electronic Receipt Delivery & Balance Transparency
- **User Story:**
  > *As a Patient, I want to receive a digital copy of my invoice and payment receipt directly on my phone after checkout.*
- **Channel:** At the desk: the receipt printed or saved by staff. By message: a payment reminder on WhatsApp, SMS or e-mail
- **Patient Experience Flow:**
  1. Following checkout at reception, staff give the patient the receipt: **Receipt** → **Print**, **Save PDF** or **Save to documents** (US-ACC-03). The system does not send the receipt or a PDF link.
  2. If the invoice still has a balance the patient owes, the *Invoice issued* automation (US-ADM-06; off until the clinic switches it on) or a staff member's **Send payment reminder** on the invoice sends the patient the clinic's *Payment reminder* text:
     > *"Hello [First name], this is a reminder from [Clinic] that [Amount] is due. Your outstanding balance is [Balance]. For any questions, please call us on [Branch phone]."*
  > Gap (audit 2026-10-25): there is no automatic digital receipt (no message with receipt number or PDF link after payment); the receipt leaves the clinic only printed or as a file staff save.

---

### US-PAT-05: Marketing Opt-Out (WhatsApp STOP Protocol)
- **User Story:**
  > *As a Patient, I want to easily opt out of promotional messages by replying 'STOP' so that my communication preferences are immediately respected.*
- **Channel:** Inbound WhatsApp webhook
- **Patient Experience Flow:**
  1. Patient receives a promotional or seasonal campaign message.
  2. Patient replies: `STOP` or `إيقاف`.
  3. The system webhook processes the keyword (or the *Stop promotions* button) and switches the patient's marketing consent off, recorded with the method *patient reply*, the date and no staff user. Nothing is sent back to the patient.
  - **Expected Outcome & System Side Effects:**
    - Campaigns skip the patient from then on; critical appointment reminders continue.
    - The patient's consent card shows *Stopped by WhatsApp reply on {date}*.

---

## 10. Persona 8: Every Signed-In Staff Member

**Persona:** Any user of the clinic app, whatever their role  
**Primary Mission:** Work comfortably on a light or dark screen, stay informed about the platform, understand at once when the clinic's account limits what can be done, and — when working in several clinics — move between them with one sign-in.

---

### US-ALL-01: Choosing Light, Dark or System Theme
- **User Story:**
  > *As any staff member, I want to choose a light or a dark screen, or follow my device, so that I can work comfortably in a bright clinic or late in the evening.*
- **Permissions Required:** none (a personal preference)
- **UI Route:** user menu (your name in the top bar) → **Theme**
- **How to Do the Job (Step-by-Step):**
  1. Click your name in the top bar to open the user menu.
  2. Under **Theme**, choose **Light**, **Dark** or **System** (follows the device's setting — the default).
- **Expected Outcome & System Side Effects:**
  - The whole app switches at once. The choice is saved to your account, so each person keeps their own, also on another computer after signing in there.
  - The first screen paints in your remembered theme, with no white flash.
  - Clinical drawings keep their light colours (tooth chart, periodontal graph, heat map and 3-D view, research plots, report charts, QR codes); printouts and PDFs are always light.
  - During a support session the choice is not saved to the account. Operators have the same choice in the console header and on *My account*.

---

### US-ALL-02: Reading Platform Announcements
- **User Story:**
  > *As any staff member, I want notices from the platform (for example a maintenance window or a new feature) to reach me in my own language, so that nothing takes me by surprise.*
- **Permissions Required:** none (any signed-in user)
- **UI Route:** the bell (Alerts) in the top bar; the red bar above the page for critical notices
- **How to Do the Job (Step-by-Step):**
  1. Open the **bell**. Announcements appear with the other alerts, in your interface language.
  2. If an announcement can be dismissed, dismiss it — it no longer shows for you.
  3. A **critical** announcement also shows as a red bar at the top of every page until its time window ends.
- **Expected Outcome & System Side Effects:**
  - You see only announcements whose audience matches your clinic (all clinics, its plan, one of its specialties, or the clinic itself) and your role (some are for Owners and Admins only), and only during their window.
  - Switching the interface language shows the same notices in the new language.

---

### US-ALL-03: Understanding the Clinic Status Banner
- **User Story:**
  > *As any staff member, I want a clear bar at the top when the clinic's account is on trial, overdue, read-only or cancelled, so that I know why something cannot be saved and who must act.*
- **Permissions Required:** none
- **UI Route:** the bar above every page of the clinic app
- **How to Do the Job (Step-by-Step):**
  1. Read the bar:
     - *Trial — n days left* (Owners only; *Trial — last day…* on the last day, *Trial ended — contact us…* during the grace) — with **Choose a plan**.
     - *This account is past due. Please settle it to avoid interruption.* (Owners only) — with **Pay now**.
     - *This clinic is read-only for now: changes and patient reminders are paused. You can still view and export your data.* (everyone) — Owners also see **Pay now**.
     - *This clinic account has been cancelled. You can still view and export your data.* (Owners — the only ones who can still sign in) — with **Choose a plan**.
  2. If you try to save while the clinic is read-only, a message says *This clinic is read-only right now — the change was not saved.* and the form keeps what you typed.
- **Expected Outcome & System Side Effects:**
  - The bar re-reads the clinic's status every minute; a change made by the platform reaches every open session within 60 seconds.
  - *Choose a plan* and *Pay now* show only to the Owner and open the Subscription page (US-OWN-10, US-OWN-11).

---

### US-ALL-04: Signing In on a Clinic's Address
- **User Story:**
  > *As any staff member, I want to sign in on my clinic's own address and see its name and logo, and to be taken to my own clinic if I open another clinic's address, so that signing in is simple and safe.*
- **Permissions Required:** none
- **UI Route:** `/login` on `https://<clinic>.<base domain>` or on the clinic's own domain
- **How to Do the Job (Step-by-Step):**
  1. Open your clinic's address. The sign-in page shows the clinic's name and logo.
  2. Sign in as usual — with your second factor if you have one (US-OWN-06).
  3. If the address belongs to another clinic, you are taken to your own clinic's address and signed in there automatically (*Signing you in — Taking you to your clinic…*).
- **Expected Outcome & System Side Effects:**
  - The address never decides who gets in — your account does. No session is ever opened on another clinic's address.
  - An address no clinic uses shows *Address not in use* with **Go to the main sign-in**.
  - The main address keeps working for everyone.
  - The hand-over link works once and for 60 seconds; an expired one asks you to sign in again.
  - *(v1.31)* If you work in several clinics and this address belongs to one of them, that clinic opens directly — no hand-over (US-ALL-05).

---

### US-ALL-05: Signing In Once When You Work in Several Clinics
- **User Story:**
  > *As a staff member who works in more than one clinic, I want to sign in once with one e-mail and one password and land in the clinic I used last, so that I never juggle two accounts.*
- **Permissions Required:** none
- **UI Route:** `/login` on the main address
- **How to Do the Job (Step-by-Step):**
  1. Open the sign-in page and sign in with your e-mail and password — and your code if the clinic asks for it (US-OWN-06).
  2. The clinic you used last opens.
  3. To go to your other clinic, use **Switch clinic** in the user menu (US-ALL-07).
- **Expected Outcome & System Side Effects:**
  - If you work in only one clinic, nothing changes: no extra step, no new password.
  - On a clinic's own address (US-ALL-04), that clinic opens directly when you work there.
  - If only one of your clinics can be opened, it opens directly. If no clinic was used before, or the one you used last can no longer be opened, and two or more can be opened, you choose (US-ALL-06).
  - Each clinic sees only its own data and gives you only its own roles; a session always belongs to one clinic.
  - A clinic that deactivates you closes only that clinic; you still sign in to the others. With no clinic left to open, sign-in says the account is inactive.

---

### US-ALL-06: Choosing a Clinic After Sign-In
- **User Story:**
  > *As a staff member who works in several clinics, I want to pick the clinic to open when the system cannot tell which one I want, so that I start in the right place.*
- **Permissions Required:** none
- **UI Route:** `/login` → *Choose a clinic*
- **How to Do the Job (Step-by-Step):**
  1. Sign in. When no clinic was used before, or the one you used last can no longer be opened, the page *Choose a clinic* appears: *You work in more than one clinic. Which one do you want to open?*
  2. Read the list: each row shows the clinic's name and logo, your roles there and its state (*read-only* for a suspended clinic, *cancelled*).
  3. Click a clinic. It opens (*Opening…*).
  4. If that clinic asks for a second factor for your role, enter your code first.
- **Expected Outcome & System Side Effects:**
  - The choice works once and for 5 minutes; after that the page says *This clinic choice has expired. Please sign in again.*
  - Only clinics you can open are listed: never one where you are inactive, never a deleted clinic, and a cancelled clinic only if you are its Owner.
  - The clinic you choose becomes your last-used clinic for the next sign-in. A clinic with its own address takes you there and signs you in (US-ALL-04).

---

### US-ALL-07: Switching Clinic From the User Menu
- **User Story:**
  > *As a staff member who works in several clinics, I want to move to my other clinic in two clicks, so that I can check something there without signing out and in again.*
- **Permissions Required:** none (the item shows only when you can open two or more clinics)
- **UI Route:** user menu (your name in the top bar) → **Switch clinic**
- **How to Do the Job (Step-by-Step):**
  1. Click your name in the top bar and choose **Switch clinic**.
  2. In *Switch clinic*, click the other clinic. The clinic you are in shows *open now*.
  3. If that clinic asks for a second factor for your role and you have not entered your code since you signed in, enter it.
- **Expected Outcome & System Side Effects:**
  - The page reloads in the chosen clinic with a fresh session. Your session in the previous clinic ends on this device (*You will be signed out of this one on this device.*); your other devices are not affected.
  - Nothing of the previous clinic stays on the screen. The switch is recorded in the audit logs of both clinics.
  - The clinic you switch to becomes your last-used clinic. A clinic with its own address takes you there (US-ALL-04).
  - Not available during a support session.

---

### US-ALL-08: Joining Another Clinic With Your Existing Account
- **User Story:**
  > *As a staff member who already has an account in one clinic, I want to accept another clinic's invitation by signing in with my usual password, so that I keep one account for both clinics.*
- **Permissions Required:** none (the invitation link)
- **UI Route:** `/invite` (the link in the e-mail)
- **How to Do the Job (Step-by-Step):**
  1. Open the e-mail *You are invited to join <clinic>*. It says you already have an account; open its link within 72 hours.
  2. The page *Join <clinic>* says *You already have an account. Sign in with your usual password to join <clinic> — your other clinics stay as they are.* It asks only for your password.
  3. Enter your password and click **Sign in and join**. If you have an authenticator and the clinic asks for it, enter your code.
  4. You land in the new clinic, signed in.
- **Expected Outcome & System Side Effects:**
  - No second account and no new password; your other clinics are unchanged.
  - A wrong password does not use up the link — try again. Wrong passwords count towards your lock-out like any sign-in (US-ALL-10).
  - Forgot your password? **Forgot password?** on the page resets it for all your clinics.
  - A used, replaced or expired link says *This invitation no longer works* — ask the clinic to send a new one. An invitation you let expire changes nothing in your account.

---

### US-ALL-09: Changing Your Sign-In E-mail
- **User Story:**
  > *As any staff member, I want to change the e-mail I sign in with myself, so that every clinic I work in follows without my asking each one.*
- **Permissions Required:** none (your own account; not offered during a support session)
- **UI Route:** user menu → **My profile** → **Change** next to your e-mail
- **How to Do the Job (Step-by-Step):**
  1. Open the user menu and click **My profile**.
  2. Next to **Email**, click **Change**.
  3. Enter the **New sign-in e-mail** and your **Current password**, then click **Change e-mail**.
- **Expected Outcome & System Side Effects:**
  - *Your sign-in e-mail was changed.* Every clinic you work in shows the new e-mail; sign in with it from now on.
  - The old address receives a notice (*Your sign-in e-mail was changed*) in case it was not you.
  - An e-mail already used by another account is refused. A wrong current password counts towards your lock-out.
  - The change is recorded in the audit log of each of your clinics.

---

### US-ALL-10: One Password and One Authenticator for All Your Clinics
- **User Story:**
  > *As a staff member who works in several clinics, I want one password and one authenticator for all of them, so that I have a single set of credentials to protect.*
- **Permissions Required:** none
- **UI Route:** user menu → **Change password** and **Two-step sign-in**; **Forgot password?** on the sign-in page
- **How to Do the Job (Step-by-Step):**
  1. To change your password, open the user menu → **Change password**. The new password works in all your clinics.
  2. If you forgot it, use **Forgot password?** on the sign-in page; the new password works in all your clinics.
  3. Your authenticator (user menu → **Two-step sign-in**, US-OWN-06) is the same in every clinic. Each clinic decides whether to ask for it for your role there.
- **Expected Outcome & System Side Effects:**
  - Changing your password keeps you signed in on this screen and ends every other session — in all your clinics, on every device. A password reset ends them all.
  - Five wrong passwords lock you out of all your clinics for 15 minutes, not just one: the lock is on you, not on a clinic.
  - While you also work in another clinic, a clinic's Owner or Admin cannot change your password or e-mail or reset your authenticator (US-ADM-14). If you lose your authenticator, use a recovery code or ask platform support (US-OPS-27).

---

### US-ALL-11: Inserting Suggested Text Instead of Typing
- **User Story:**
  > *As any member of the clinic team, I want to put ready, complete sentences into long text fields with one click, so that I write less and the clinic's notes read the same way.*
- **Permissions Required:** `text_suggestions:read` (every role)
- **UI Route:** every long text field — the visit's complaint, clinical and examination notes, follow-up notes, procedure and finding notes, chart and tooth notes, treatment-plan notes, intake note, booking and waitlist notes, cancellation and reschedule reasons, periodontal and skin notes, document descriptions, message text, billing notes and reasons
- **How to Do the Job (Step-by-Step):**
  1. Press **Suggestions** on the field's label row. The dialog lists the clinic's sentences for that kind of field, then **Mine**, in your language first and then the other, with a search box (Arabic letter forms and digits are matched loosely).
  2. Click a sentence: an empty field takes it as it is; if you had placed the cursor inside the text it goes in there; otherwise it is added on a new line. Click more to add them one after another, then press **Done** (or Escape).
  3. To keep a text you write often, type it in the field, open **Suggestions** and choose **Save current text as my suggestion**: the title is the first line and the language is guessed from the text — change either, then **Save**.
  4. Your own suggestions have **Edit** and **Delete** next to them.
- **Expected Outcome & System Side Effects:**
  - Inserting only fills the field — save the form as usual. A sentence that would make the text longer than the field allows is not inserted (the dialog says so).
  - Your suggestions are private (nobody else, not even the Owner, sees them), kept per kind of field, at most 200.
  - The button is not shown on a read-only field (a finished visit) or without the grant. In a read-only support session or a suspended clinic, sentences still insert but saving your own is refused.

---

## 11. Persona 9: Prospective Clinic / Website Visitor

**Persona:** A doctor, clinic owner or manager visiting the public site, without an account  
**Primary Mission:** Find out honestly how the system fits their specialty, ask for what is missing, book a demo, or open a trial clinic on their own.

The public site is static and bilingual: Arabic at `/`, English at `/en/` (every path below also exists under `/en/`). The journey at the top of the home page plays on a dark stage and reads the specialty registry live; the sections below it and the other pages stay light. Its forms post to the platform's public API, which needs no sign-in, checks a short in-browser security puzzle on every form, limits submissions per address and per contact, and never echoes back what was typed.

---

### US-VIS-01: Exploring My Specialty on the Public Site
- **User Story:**
  > *As a visiting doctor, I want to be guided to my specialty and told honestly what is ready today, so that I know whether the system fits my clinic.*
- **Access:** public, no account
- **UI Route:** `/` (journey and home page), `/specialties/`, one page per specialty (e.g. `/dentistry/`)
- **How to Do the Job (Step-by-Step):**
  1. Open the site. On a dark stage the intro greets you — *Hi, Doc. Let's dive into your practice.* — with **Explore my specialty** and **Skip intro**.
  2. Answer *What do you practise?*: **Explore the body** or **Browse all specialties**. Every specialty carries a status chip: *Available*, *Partly covered*, *Early access*, *Coming* or *Not yet*.
  3. **Explore the body** shows a drawn figure beside the same regions as buttons (*Choose a part of the body*), so the keyboard works as well as the mouse. The figure is see-through: the skeleton and the organs are drawn inside the body, and each organ is its region (brain, heart, lungs, liver/stomach/intestines for the abdomen, kidneys, bladder for the pelvis, the large joints); an organ whose region has no specialty yet stays drawn but quiet. Above it, **Skin / Skeleton / Organs** brings one layer forward (*Organs* first; arrow keys move between them; it changes only the picture and comes back after zooming in and out). When the body appears the heart beats and the lungs breathe gently for a few seconds, then rest; pointing at them wakes them again (nothing moves when the device asks for reduced motion). Point at a region or tab to its button: a label card lists its specialties with their status and, for available or partly covered ones, *N workflows* (the lines the specialty really includes).
  4. Choose a region to list its specialties (*Specialties for {region}*). **Head and neck** zooms into the head (*Choose a part of the head*, e.g. *Eyes* or *Mouth*); **Mouth** turns into a dental arch with **Teeth**, **Gums** and **Jaw** (*Teeth, gums or jaw*). **Zoom out** or Escape steps back one level. **Skin** (it lights up the whole outline) and **Whole person** are chosen from their buttons only.
  5. Pick a specialty: an available or partly covered one assembles its workspace (US-VIS-07); any other opens the honest *We're not there yet.* screen (US-VIS-02). **Back** returns to *What do you practise?*; **My specialty isn't listed** opens the request form.
- **Expected Outcome & System Side Effects:**
  - The chosen specialty is kept in the address, so a shared link opens the same screen; the greeting and the full specialty list also work without JavaScript.
  - The journey reads the platform's specialty registry (US-OPS-11) live, so a console change shows within about a minute without rebuilding the site; when the platform cannot be reached it silently keeps the copy built into the site. The specialty pages, `/specialties/` and pricing show the registry as of the site's last build.
  - The drawing is never mirrored: in Arabic it stays left-to-right like an anatomy chart (the patient's heart side on your right). With reduced motion every zoom shows at once.
  - Anonymous, cookie-free visit statistics (no address or personal data) feed the visitor steps of the platform funnel (US-OPS-12); pointing at a region is never tracked. A build check stops the site from claiming anything the product cannot do.

---

### US-VIS-02: Requesting a Specialty That Is Not Ready
- **User Story:**
  > *As a doctor whose specialty is not ready, I want to say I need it in a short form, so that the platform builds it next and tells me when it moves forward.*
- **Access:** public, no account
- **UI Route:** the journey's not-yet screen (`/?s=<specialty>`), then `/specialties/request/` (from **Request my specialty**, **Tell us what's missing**, **Join as a design partner**, **Apply for early access** or **My specialty isn't listed**)
- **How to Do the Job (Step-by-Step):**
  1. Choosing a specialty that is not ready (e.g. *Cardiology*, marked *Not yet*) shows *We're not there yet. But we want to be.* — *Your specialty could be the next one we build — with doctors like you.* — with the number of doctors who asked, once there are at least ten. The main button follows the status: **Request my specialty** (*Not yet*), **Join as a design partner** (*Coming* — the form opens with *I'd like to be a design partner* ticked) or **Apply for early access** (*Early access*); **See what we already do**, **Book a demo** and **Choose another specialty** are always there.
  2. The form opens with the specialty already chosen (or type *Your specialty*).
  3. Fill in your full name, your role, clinic name, country, city, a mobile (WhatsApp) **or** an e-mail — one is enough — and what you would need most; optionally tick *I'd like to be a design partner*.
  4. Tick *You may contact me about this request* (required); optionally news and offers, and progress notices.
  5. Click **Send my request**. A short security check (*Checking that you are human…*) runs in the browser.
- **Expected Outcome & System Side Effects:**
  - *Thanks — you're on the list.* — nothing you typed is shown back.
  - The same contact and specialty within 30 days answers *You are already on the list for this specialty.*
  - The request becomes a lead in the operator console with its source, specialty, consents (with the wording version) and where you came from (US-OPS-12).
  - Too many submissions from one address (20 an hour) or one contact (5 a day) are refused politely: *Too many attempts — please try again in a few minutes.*
  - Besides Dentistry and its sub-specialties, the registry lists common specialties that are not built yet, so the whole body can be explored: cardiology, orthopedics, ear, nose and throat, neurology, internal medicine, obstetrics and gynecology, urology, gastroenterology, pulmonology, psychiatry, physiotherapy and general practice (with dermatology, ophthalmology and pediatrics) — each *Not yet* until the platform moves it on (US-OPS-11).

---

### US-VIS-03: Booking a Demo
- **User Story:**
  > *As a clinic owner, I want to book a short demo in the way that suits me, so that I can see the system with my own workflow before deciding.*
- **Access:** public, no account
- **UI Route:** `/demo/` (from **Book a demo** in the header and on every specialty screen)
- **How to Do the Job (Step-by-Step):**
  1. Click **Book a demo**.
  2. Fill in your name, role, clinic, specialty, country, city, mobile or e-mail, **Preferred time** (morning, afternoon, evening, any time) and *How should we meet?* (phone call, WhatsApp, video call); tick the contact consent.
  3. Click **Request a demo**.
- **Expected Outcome & System Side Effects:**
  - *Thanks — we will contact you to arrange the demo.*
  - A demo request (status *Requested*) is attached to a lead in the console, where support schedules it; the same security check and limits as US-VIS-02 apply.

---

### US-VIS-04: Reading Pricing, Security & Legal Pages
- **User Story:**
  > *As a clinic manager, I want to read what the product does, what it costs and how data is protected, on my phone and in my language, before I contact anyone.*
- **Access:** public, no account
- **UI Route:** `/` (sections under the journey), `/pricing/`, `/security/`, `/legal/privacy/`, `/legal/terms/`, `/legal/dpa/`, `/legal/cookies/`, `/legal/subprocessors/`
- **How to Do the Job (Step-by-Step):**
  1. Scroll past the journey: *Why clinics choose us*, *What you get*, *Specialties*, *Security*, *Pricing*, *Frequently asked questions*.
  2. **Pricing**: monthly / yearly plans with their users, doctors, branches, messages and storage; *Prices are indicative and may change before launch.*
  3. **Security** (*How we protect your data*): every clinic kept apart, protected sign-in with a second factor, encrypted backups, a full audit trail, privacy by design.
  4. Footer **Legal**: privacy policy, terms of service, data processing agreement, cookie notice, sub-processors.
  5. Switch language with **العربية** / English in the header.
- **Expected Outcome & System Side Effects:**
  - Prices are the public plans the operator maintains (US-OPS-09), as of the site's last build — placeholders until real prices are set (decision D4).
  - Legal pages show *This page is a draft pending legal review* until reviewed texts replace them.
  - Every page carries a title, description and Arabic/English alternates for search engines.

---

### US-VIS-05: Starting a Free Trial (Self-Service Sign-Up)
- **User Story:**
  > *As a clinic owner, I want to open a trial clinic myself in a few minutes, without a card, so that I can try the system with my team.*
- **Access:** public, no account
- **UI Route:** `/signup` in the clinic app (opened by **Start free trial**, pre-filled from the site with the specialty `?s=` and the language `?lang=`), then `/signup/verify`
- **How to Do the Job (Step-by-Step):**
  1. Click **Start free trial**. On *Start your free trial*, fill in clinic name, first and last name, work e-mail, mobile number, password, country, city and specialty (pre-filled from the journey).
  2. Accept the terms of service and the privacy policy, then click **Create my clinic**.
  3. *Check your e-mail*: open the link within 24 hours (**Send a new link** if it does not arrive).
  4. The link opens `/signup/verify` (*Creating your clinic…*) and you land signed in as the clinic's Owner — *Welcome! Your clinic is ready.* When two-step sign-in is enforced for Owners, you set up your authenticator first (US-OWN-06).
  5. Follow the onboarding checklist on the dashboard (US-OWN-07).
- **Expected Outcome & System Side Effects:**
  - A **trial** clinic (14 days) is created with the chosen specialty as primary, a main branch, the system roles, clinical catalogue, message templates, services and billing defaults; the Owner's password is the one typed at sign-up.
  - Only *available* or *partly covered* specialties can be chosen; any other choice turns the form into **Request my specialty**.
  - An e-mail that already has an account answers *This e-mail already has an account. Sign in instead.*; a used or expired link explains and offers a new one.
  - A lead with source *trial* is linked to the new clinic in the console; the trial-end rules then apply (US-SYS-07). The platform can switch sign-up off — the site then shows *Book a demo* only.

---

### US-VIS-06: Unsubscribing from Lead E-mails
- **User Story:**
  > *As someone who asked about the product, I want to stop the platform's news and progress e-mails with one click.*
- **Access:** public — the link in every marketing or progress e-mail
- **UI Route:** `/unsubscribe/`
- **How to Do the Job (Step-by-Step):**
  1. Click the unsubscribe link at the bottom of the e-mail.
  2. On *Stop e-mails from us*, click **Unsubscribe**.
- **Expected Outcome & System Side Effects:**
  - *You are unsubscribed.* — the marketing and progress consents are withdrawn (their times are kept) and recorded on the lead.
  - A damaged link shows *This link is not valid.*

---

### US-VIS-07: Seeing My Workspace and Touring Real Screens
- **User Story:**
  > *As a visiting doctor whose specialty is ready, I want to see the workspace I would get and walk through the real screens, so that I meet my clinic before I create it.*
- **Access:** public, no account
- **UI Route:** `/?s=<specialty>` (the journey); *See it in action* on each specialty page (e.g. `/dentistry/`)
- **How to Do the Job (Step-by-Step):**
  1. Choose an available or partly covered specialty (US-VIS-01). *Built for {specialty}.* appears and the workspace assembles: a dental arch for Dentistry and its sub-specialties, a soft glow for the others, with one card for each line the specialty includes today (a partly covered one shows them under *Included today*).
  2. Click **Skip** to see the end at once, or let it finish (2.5 seconds at most).
  3. Click a card to open the tour at its step (e.g. *Dental chart* → *Teeth that look like teeth*).
  4. At the end — *This is your clinic.* — a partly covered specialty also lists *Not included yet*. Choose **Explore your workflow** (the tour from the start), **Start free trial** (US-VIS-05), **Book a demo** (US-VIS-03), **Tell us what's missing** (partly covered only, US-VIS-02) or **Choose another specialty**.
  5. In the tour, move with **Previous** / **Next**, the arrow keys or a swipe through seven steps — the day board, the patient page, the visit, the dental chart, the periodontal chart, the treatment plan and the invoice — then **Finish the tour**; in the journey, *Ready to run your clinic in one place?* then offers **Start free trial**, **Book a demo** and **Chat on WhatsApp**.
- **Expected Outcome & System Side Effects:**
  - The cards and the *N workflows* count come only from the included coverage lines of the registry (US-OPS-11), so the site never shows a module the specialty does not include; with reduced motion the end state shows at once.
  - Each tour step shows a real screenshot of a fictional demo clinic in the page's language — phone-sized on a narrow screen — captioned *Screens of a fictional demo clinic*; a step without a screenshot, or whose image fails to load, shows a drawn screen captioned *Illustrative screens*.
  - Starting and finishing the tour are counted in the platform funnel (*Started the demo tour*, *Finished the demo tour* — US-OPS-12).

---

## 12. Persona 10: Platform Operator (Operator Console)

**Roles:** `platform_owner`, `platform_support`, `platform_finance`, `platform_viewer` (see section 1)  
**Primary Mission:** Run the service for every clinic — bring clinics in, keep them healthy and safe, help their staff and bill them — without ever seeing patient data.

The console is a separate app (`admin.<domain>`), reachable only from allowed networks. Its menu is grouped into **Operate** (Overview, Clinics, Staff search, Support sessions, Health), **Commerce** (Plans, Feature switches, Subscriptions, Invoices, Revenue), **Growth** (Leads, Specialties, Demand, Funnel) and **Platform** (Announcements, Audit log, Administrators, Settings, My account); each entry shows only for the roles allowed to use it. Risky actions ask for a fresh authenticator code or a passkey (*Confirm with your code* — the "step-up").

---

### US-OPS-01: Signing In to the Operator Console
- **User Story:**
  > *As a platform operator, I want a separate, strongly protected sign-in, so that the power over every clinic stays in trusted hands.*
- **Permissions Required:** any platform role, from an allowed address (`PLATFORM_ALLOWED_IPS`)
- **UI Route:** `/sign-in`, `/factor-setup`, `/accept-invite`
- **How to Do the Job (Step-by-Step):**
  1. The first platform owner is created on the server with `platform-bootstrap` (it refuses a second run). Other operators get an invitation e-mail from a platform owner: open the link (`/accept-invite`, valid 60 minutes) and choose a password.
  2. On **Operator sign-in**, enter e-mail and password and click **Continue**.
  3. First time: **Set up your authenticator** (scan, enter the code, **Confirm and continue**), then save the **Recovery codes** (**I saved these codes**).
  4. Every sign-in: **Enter your code** and click **Sign in** — or **Use passkey** if you added one, or **Use a recovery code**.
- **Expected Outcome & System Side Effects:**
  - A clinic session cannot open the console and a console session cannot open the clinic app; the same e-mail may exist in both.
  - A session ends after 15 minutes without activity; five failures lock the account for 15 minutes, doubling on each further lock-out.
  - An address outside the allowed list gets "not found"; every console request — reads included — is written to the platform audit log.

---

### US-OPS-02: Overview & Clinics List
- **User Story:**
  > *As a platform operator, I want to see every clinic, its status and its usage at a glance, so that I can spot problems without touching the database.*
- **Permissions Required:** `overview:read`, `tenants:read` (every role); `tenants:export` (owner, support, finance) for the CSV
- **UI Route:** `/` (Overview), `/tenants` (Clinics)
- **How to Do the Job (Step-by-Step):**
  1. **Overview**: clinics by status, new in 7 / 30 days, messages today, server errors in the last hour, background queues, clinics near / over a limit, overrides ending in 14 days, trials ending this week, new leads this week, leads due for anonymisation. A clinic tile opens the filtered list.
  2. **Clinics**: search by name, address name or Owner e-mail; filter by status, type and country. Columns: branches, active users, patients, messages this month, storage, created, last activity.
  3. Click **Export CSV** to download the list.
- **Expected Outcome & System Side Effects:**
  - No patient or clinical data appears anywhere; staff appear only as names, e-mails, roles and status.
  - The export is itself recorded in the platform audit log.

---

### US-OPS-03: Reading a Clinic Page
- **User Story:**
  > *As a platform operator, I want one page per clinic with everything about its account, so that I can answer any question about it.*
- **Permissions Required:** `tenants:read`; the *Subscription* tab needs `billing:read`, *Support access* `support:read_only`, *Audit* `audit:read`
- **UI Route:** `/tenants/:id` (`?tab=` keeps the open tab)
- **How to Do the Job (Step-by-Step):**
  1. Open a clinic from the list. The header shows its name, address name, plan, trial end date and status badge, with the actions your role allows.
  2. Use the tabs: **Profile** (details, Owners, specialties, status history with who and why), **Staff** (names, roles, status, locked, two-step state), **Branches**, **Plan & limits**, **Subscription**, **Features**, **Support access**, **Usage** (daily figures), **Channels**, **Audit**, **Data** (exports, deletion, custom domains — US-OPS-22).
- **Expected Outcome & System Side Effects:**
  - Browsing is safe for every role and is recorded; nothing clinical is ever shown.

---

### US-OPS-04: Suspending, Reactivating or Cancelling a Clinic
- **User Story:**
  > *As a platform operator, I want to control whether a clinic can work, with a recorded reason, so that an unpaid, abusive or closing account is handled safely and nothing is lost.*
- **Permissions Required:** `tenants:suspend` (owner, support, finance) for **Suspend** and **Reactivate** from suspended; `tenants:cancel` (owner) for **Cancel clinic** and reactivating a cancelled clinic; step-up
- **UI Route:** `/tenants/:id` (header actions)
- **How to Do the Job (Step-by-Step):**
  1. Open the clinic and click **Suspend**, **Reactivate** or **Cancel clinic**.
  2. Read the explanation, type the **Reason** (required; kept in the history and the audit log) and confirm.
  3. Enter a fresh authenticator code (or confirm with a passkey) when asked.
- **Expected Outcome & System Side Effects:**
  - **Suspend**: within a minute the clinic becomes read-only — staff can view and export but not change anything; no patient messages are sent (queued ones are skipped, running campaigns pause).
  - **Cancel**: only Owners can sign in, read-only; other staff are signed out at once; running campaigns end and queued messages are skipped.
  - **Reactivate**: everything works again. An operator suspension is never lifted by a clinic's payment.
  - Each change writes the clinic's status history and a platform audit entry; the clinic sees the status bar (US-ALL-03).

---

### US-OPS-05: Creating a New Clinic
- **User Story:**
  > *As a platform operator, I want to create a ready-to-use clinic with one form, so that a new customer can start the same day.*
- **Permissions Required:** `tenants:create` (owner, support); step-up
- **UI Route:** `/tenants/new` (**New clinic** on Clinics, or **Create clinic** on a lead)
- **How to Do the Job (Step-by-Step):**
  1. Click **New clinic**.
  2. Fill in **Clinic** (names in English and Arabic, address name — lowercase, never reused —, type, country, currency, time zone, language), **First branch** (name and code) and **Owner** (first name, last name, e-mail — no password is chosen here).
  3. In **Plan and trial**, tick **Start as a trial** if wanted and pick a plan.
  4. Under **Owner's first sign-in**, keep **E-mail a set-password link** (default) or choose **First-time password**: a strong password is filled in — keep it, type your own or click **Generate another**, and **Copy** it (MVP v1.39 §25 rule P61).
  5. Click **Create clinic** and confirm with your code. With a first-time password, a dialog shows it once more with **Copy** — give it to the Owner yourself, then **Open the clinic**.
- **Expected Outcome & System Side Effects:**
  - One step creates the clinic, its main branch, system roles, clinical catalogue, message templates, services and billing defaults, and the Owner — or nothing at all if any part fails.
  - The Owner receives an e-mail link to set their own password — or, with a first-time password, no e-mail: the Owner signs in with it once and is taken straight to **Choose your own password**; no session opens before that, and the first-time password then stops working (§6 rule 34). If it is lost, **Forgot password** on the sign-in page sends a link.
  - An address name or Owner e-mail already in use is refused before anything is created; a clinic created from a lead is linked to it.

---

### US-OPS-06: Clinic Sending Channels
- **User Story:**
  > *As a platform operator, I want to set up and check each clinic's SMS, e-mail and (when needed) WhatsApp sender, so that every clinic messages patients from its own identity.*
- **Permissions Required:** `tenants:read` to view; `channels:verify` (owner, support) to verify; `channels:write` (owner) to set credentials, disable or use the platform sender; step-up for credential changes
- **UI Route:** `/tenants/:id?tab=channels`
- **How to Do the Job (Step-by-Step):**
  1. Open the clinic's **Channels** tab: WhatsApp, SMS and e-mail with status, sender, a hint of the stored secret, last error, and whether it was connected *by the clinic* or *by support*.
  2. Platform owner: **Set credentials** (WhatsApp phone number ID, business account ID, access token, app secret; SMS gateway address and API key; SMTP host, port, user, password, reply-to) and save. Credentials are write-only and stored encrypted.
  3. Click **Verify** to test the channel; it becomes *Connected*.
  4. If needed: **Use platform sender** (the platform's shared sender), **Stop using platform sender**, or **Disable**.
- **Expected Outcome & System Side Effects:**
  - Messages leave only from the clinic's own channel, or from the platform sender when it is switched on; a disabled or failing channel sends nothing and never borrows another sender.
  - A gateway address must be a public `https` address. Secrets never appear on a screen, in a file or in a log.
  - WhatsApp is normally connected by the clinic itself (US-ADM-11).

---

### US-OPS-07: Staff Search & Sign-In Support Tools
- **User Story:**
  > *As a support operator, I want to find a clinic staff member and help them sign in, without ever knowing their password.*
- **Permissions Required:** `support:act` (owner, support); `staff:factor_reset` (owner, support) for second-factor resets; step-up for a reset
- **UI Route:** `/staff` (Staff search); `/tenants/:id?tab=staff`
- **How to Do the Job (Step-by-Step):**
  1. Open **Staff search**, type an e-mail or name (at least 3 characters) and click **Search**. Results show clinic, name, e-mail, status, last sign-in and lock state.
  2. Choose an action and give the reason: **Unlock** (clears the sign-in lock), **Send reset link** (a single-use link to their own e-mail), **End sessions** (signs them out on every device).
  3. Lost authenticator: open the clinic's **Staff** tab and click **Reset second factor** on the person's row — only after checking who is asking (support runbook) — give the reason and confirm with your code. *(v1.31)* For a person who works in several clinics, use **Reset second factor** in the **People in several clinics** card instead (US-OPS-27).
- **Expected Outcome & System Side Effects:**
  - The platform never sets, shows or receives a clinic password.
  - Each action is recorded in both the clinic's and the platform's audit logs; a factor reset e-mails the person, who sets a new one at the next sign-in.

---

### US-OPS-08: Support Sessions Inside a Clinic
- **User Story:**
  > *As a support operator, I want to see a clinic's screens as one of its staff for a limited time, so that I can understand a problem without asking for anyone's password.*
- **Permissions Required:** `support:read_only` (owner, support) for read-only sessions and the session list; `support:full` (owner) for full access; step-up
- **UI Route:** `/tenants/:id?tab=support` (**Support access** tab), `/support-sessions`
- **How to Do the Job (Step-by-Step):**
  1. Open the clinic's **Support access** tab (it shows the clinic's setting) and click **Start session**.
  2. Choose **Mode** — *Read-only*, or *Full access (needs an Owner's approval)* for a platform owner; **Act as** a staff member (a full session never acts as an Owner); the **Ticket reference**; **Minutes (1–60)**; a **Reason** of at least 10 characters. Confirm with your code.
  3. A read-only session starts at once when the clinic allows it; otherwise the request waits for an Owner (*Waiting for an Owner*; it expires after 30 minutes if unanswered).
  4. Click **Open**: the clinic app opens in a new tab with the banner *Support session: … is acting as … (read-only)*, the time left and **End session**.
  5. When done, click **End** (console) or **End session** (banner). **Support sessions** lists every session and its status.
- **Expected Outcome & System Side Effects:**
  - A read-only session refuses every save. No session can change passwords, users, roles, second factors or channels, export data or run campaigns.
  - The session ends at its end time, when an Owner ends it, when the clinic turns support access off, or when the operator signs out.
  - Every request is written to both audit logs; the clinic's Owners are notified when a session starts or is requested (US-OWN-09).

---

### US-OPS-09: Plans, Limits & Feature Switches
- **User Story:**
  > *As a platform owner or finance operator, I want to define what each plan includes and allows, adjust one clinic when needed, and switch features on or off safely, so that every clinic gets exactly what it pays for.*
- **Permissions Required:** `plans:read` (every role); `plans:write` and `features:write` (owner); `tenants:plan` and `tenants:limits` (owner, finance); step-up for changes
- **UI Route:** `/plans`, `/feature-flags`, `/tenants/:id?tab=plan`, `/tenants/:id?tab=features`
- **How to Do the Job (Step-by-Step):**
  1. **Plans** → **New plan** or **Edit**: code, names (English/Arabic), monthly and yearly prices (SAR; placeholders until set), limits (users, providers, branches, messages a month, storage — or unlimited), modules, *Show on the public site*. **Retire** a plan in use (clinics on it keep it), **Restore** a retired one, **Delete** only a plan never assigned.
  2. Clinic → **Plan & limits**: **Change plan** with a reason (modules and limits follow at once); **Override limit** with a value or *Unlimited*, an end date and a reason; **Remove override**. **Plan history** lists every change.
  3. **Feature switches** → **Change**: on or off for everyone, with an optional start time. Clinic → **Features**: each module's state (*On / Read-only / Off*) and why (*In plan*, *Not in plan*, *Switched on/off until …*, *Specialty missing*, *Off for everyone*); **Override** switches it for this clinic until an end date.
- **Expected Outcome & System Side Effects:**
  - Changes reach every open session within a minute; a clinic's own override beats the global switch until it ends.
  - Essential modules can never be switched off; a record module that is off stays readable; nothing is deleted.
  - Every change is in the platform audit log with before and after.

---

### US-OPS-10: Trials — Extend or Activate
- **User Story:**
  > *As a platform operator, I want to give a prospect more trial time or switch them to a paid plan by hand, so that a good prospect is never cut off.*
- **Permissions Required:** `tenants:trial` (owner, support, finance) to extend; `tenants:activate` (owner, finance) to activate, with step-up
- **UI Route:** `/tenants/:id` (header — **Extend trial**, **Activate**)
- **How to Do the Job (Step-by-Step):**
  1. Open a clinic in its trial (trialing, past due after its trial, or suspended because its trial ended). The header shows *Trial ends {date}* while it is trialing.
  2. **Extend trial**: the days to add (1–90) and a reason.
  3. **Activate**: choose the plan, give a reason and confirm with your code.
- **Expected Outcome & System Side Effects:**
  - Extending returns a past-due or trial-ended clinic to trialing, and patient reminders resume.
  - Activating makes the clinic active on the plan and ends the trial; the Owner's trial bar disappears.
  - Neither ever lifts an operator suspension. (A clinic can also convert itself by paying — US-OWN-10.)

---

### US-OPS-11: Specialty Registry & Clinic Specialties
- **User Story:**
  > *As a platform owner, I want to keep an honest list of body regions and specialties with their status and coverage, so that the public site, sign-up and each clinic's modules all follow it.*
- **Permissions Required:** `registry:read` (every role); `registry:write` (owner); `tenants:specialties` (owner, support)
- **UI Route:** `/specialties`; clinic page **Profile** → specialties card
- **How to Do the Job (Step-by-Step):**
  1. **Specialties** → **Body regions** → **New body region**: names, parent and *Body-map anchor* — where the region sits on the public site's drawing (*Head*, *Mouth*, *Teeth*, *Gums*, *Chest and heart*, … *Whole person*), or *Not on the body map* (a button only).
  2. **New specialty**: names and summaries (English/Arabic), parent specialty, body regions, the modules it switches on, coverage lines (included / not yet), ratings (fit, market, risk), order, featured, internal notes. Each coverage line has *Shown as*: a workspace card with its icon and tour step on the public site (*Appointments*, *Dental chart*, *Periodontal chart*, … *Reports*), or *Plain line*.
  3. **Change status** with a note: *Requested, Planned, In development, Beta, Partial, Available, Declined*. *Available* and *Partial* need module keys that exist.
  4. When a specialty reaches *Beta* or *Available*, **Notify requesters** e-mails the people who asked to hear about it.
  5. **View on site** on a specialty's row (any status but *Declined*) opens its screen on the public site in a new tab.
  6. Clinic page → **Edit specialties**: choose among available, partial and beta specialties, exactly one primary.
- **Expected Outcome & System Side Effects:**
  - A clinic's modules follow its specialties within a minute; every status change is kept in the history.
  - An included line *Shown as* a specialty module the specialty does not switch on (e.g. *Periodontal chart* without `dental.perio`) is refused: *An included coverage line can name a specialty module only when the specialty has that module*.
  - The public site's journey shows a registry change within about a minute, without rebuilding the site (US-VIS-01); the specialty pages and the specialties list follow at the site's next build.
  - The starting registry holds Dentistry and its sub-specialties with their cards, and common specialties not built yet as *Requested* (US-VIS-02); it never overwrites an operator's edits.

---

### US-OPS-12: Leads, Demand & Funnel
- **User Story:**
  > *As a platform operator, I want every prospect in one list with their requests and consents, and to see which specialties are asked for and where prospects drop off, so that sales and the next specialty are decided on evidence.*
- **Permissions Required:** `leads:read` and `demand:read` (every role); `leads:write` (owner, support); `leads:erase` and `leads:export` (owner, step-up)
- **UI Route:** `/leads`, `/leads/new`, `/leads/:id`, `/demand`, `/funnel`
- **How to Do the Job (Step-by-Step):**
  1. **Leads**: search by name, clinic, e-mail or phone; filter by status, source (*Demo request, Specialty request, Trial, Entered by hand, Referral*), assignee or *Needs review*. Public-site requests and sign-ups arrive here by themselves.
  2. **New lead**: contact, interest, why the data is held (lawful basis, where the contact came from) and consents with their wording version; a possible duplicate (same e-mail or phone) is shown first.
  3. On a lead: move its status (*Mark contacted, Mark qualified, Demo scheduled, Mark won, Mark lost, Move to nurture*), **Assign to me**, write notes, **Add request**, **Add demo** (schedule, mark done or no show), **Merge** another lead into it, **Create clinic** (opens the new-clinic form pre-filled and links the clinic), or **Erase** (platform owner — removes personal data, keeps the counts).
  4. **Demand**: specialties ranked by score — requests in the last 30 days and in total, qualified leads, design partners, countries, trend; free-text requests get **Map to specialty**.
  5. **Funnel**: lead steps from *New* to *Won* with conversion and the biggest drop; *Public site visitors* steps — *Visited the site*, *Started the journey or explored*, *Explored the body*, *Chose a specialty*, *Saw the workspace preview*, *Requested a specialty*, *Started the demo tour*, *Finished the demo tour*, *Asked for a demo or started a trial*; the median minutes from sign-up to the first appointment.
- **Expected Outcome & System Side Effects:**
  - Leads with no clinic and no activity for 24 months are anonymised by the daily job (listed 30 days before).
  - Merging cannot be undone; an erased lead is read-only and never matched again; exports exclude erased leads and are recorded.
  - Visitor steps count anonymous sessions; pointing at a body region is never counted — only choosing one (*Explored the body*).

---

### US-OPS-13: Announcements to Clinics
- **User Story:**
  > *As a platform operator, I want to post a bilingual notice to all or some clinics for a time window, so that maintenance and new features are announced where staff will see them.*
- **Permissions Required:** `announcements:write` (owner, support)
- **UI Route:** `/announcements`
- **How to Do the Job (Step-by-Step):**
  1. **Announcements** → **New announcement**.
  2. Title and text in English and Arabic (with a preview), **Severity** (*Information, Warning, Critical*), **Audience** (all clinics, or chosen plans, specialties or clinics), **Who sees it** (*Everyone* or *Owners and Admins only*), **Starts** and **Ends**, and *Users can dismiss it*.
  3. Save. To stop it early, click **End**.
- **Expected Outcome & System Side Effects:**
  - Matching clinics see it in the bell during the window, each user in their own language (US-ALL-02); a critical one also shows the red bar.
  - The list shows each announcement as *Scheduled*, *Live* or *Ended*.

---

### US-OPS-14: System Health & Logging Drill
- **User Story:**
  > *As a platform operator, I want one page that shows whether the system is healthy and lets me retry failed work, so that incidents are handled without server access.*
- **Permissions Required:** `health:read` (every role); `queues:retry` (owner, support); `health:drill` (owner, step-up)
- **UI Route:** `/health`
- **How to Do the Job (Step-by-Step):**
  1. **Health** shows the readiness of the database, Redis and file storage, server errors in the last hour, each background queue (waiting / active / delayed / failed), failed messages per clinic in the last 24 hours and webhook problems. **Refresh** reloads it.
  2. Click **Retry failed** on a queue to run its failed jobs again.
  3. Platform owner: click **Run logging drill** and confirm with your code; a reference appears (**Copy**) to search for in the log screen.
- **Expected Outcome & System Side Effects:**
  - Retries and drills are recorded in the platform audit log.
  - The drill writes one harmless, tagged test error, proving that logs reach the log store (US-SYS-12).

---

### US-OPS-15: Platform Audit Log
- **User Story:**
  > *As a platform owner, I want an unchangeable record of everything operators did, so that the power over every clinic stays accountable.*
- **Permissions Required:** `audit:read` (owner; support sees clinic entries and their own); `audit:export` (owner, step-up)
- **UI Route:** `/audit`
- **How to Do the Job (Step-by-Step):**
  1. Open **Audit log**.
  2. Filter by action (starts with, e.g. `tenant.`), outcome (*Succeeded, Refused, Failed*) and dates.
  3. Read time, operator, clinic, action, reason and address.
  4. Platform owner: **Export CSV** (your code is asked).
- **Expected Outcome & System Side Effects:**
  - One entry exists for every console request, refused ones included; the database refuses any change or deletion of an entry.
  - The export is itself recorded.

---

### US-OPS-16: Administrators, My Account & Passkeys
- **User Story:**
  > *As a platform owner, I want to manage who works in the console and how they sign in, and every operator wants to look after their own account.*
- **Permissions Required:** `admins:manage` and `settings:write` (owner); *My account* — every operator; step-up for security changes
- **UI Route:** `/admins`, `/account`, `/settings`
- **How to Do the Job (Step-by-Step):**
  1. **Administrators** → **Invite administrator** (name, e-mail, role) → **Send invitation**. Change a role, **Deactivate** / **Reactivate**, or **Reset authenticator**.
  2. **My account**: change your password, **Generate new recovery codes**, and choose the theme (Light / Dark / System).
  3. **Passkeys** (on My account): give it a name (e.g. *Work laptop*) and click **Add passkey**; **Remove** one you no longer use. Add at least two. Then sign in with **Use passkey** and confirm risky actions with **Confirm with a passkey instead**.
  4. **Settings** (platform owner): **Passkey required** — operators with two or more passkeys must use one; a code then counts only as recovery.
- **Expected Outcome & System Side Effects:**
  - The last active platform owner can never be deactivated or demoted; resetting another operator's authenticator needs a different platform owner.
  - Password, factor, recovery-code and passkey changes e-mail the operator and are in the platform audit log.

---

### US-OPS-17: Commerce — Subscriptions
- **User Story:**
  > *As a finance operator, I want to see every clinic's subscription, renewal and dunning stage, and act on one when needed, so that paying clinics stay active and failing payments are followed up.*
- **Permissions Required:** `billing:read` (every role); `billing:write` (owner, finance)
- **UI Route:** `/subscriptions`, `/subscriptions/:id`
- **How to Do the Job (Step-by-Step):**
  1. **Subscriptions**: filter by clinic name, status (*Awaiting payment, Active, Past due, Unpaid, Ended*), method (*Card, Bank transfer*) or *In dunning only*. Each row shows the clinic, plan, renewal (or end) date, MRR and retries.
  2. Open one: current period, cancellation, scheduled change, saved card, **Dunning** (past due since, retries so far, next retry, hard decline), invoices, payments and **History**.
  3. **Change plan**: *Now* (no charge — the next invoice carries the new price) or *At renewal*; plans that are not public are allowed. Give a reason.
  4. On a past-due card subscription: **Retry charge now** (works even after a hard decline).
- **Expected Outcome & System Side Effects:**
  - Every action needs a reason and is a platform audit entry; support and viewers only read.
  - A successful retry makes the subscription and the clinic active again (*Charged — the subscription is active again.*).

---

### US-OPS-18: Commerce — Platform Invoices
- **User Story:**
  > *As a finance operator, I want to manage the tax invoices the platform issues to clinics, with their e-invoice status, so that billing stays correct and compliant.*
- **Permissions Required:** `billing:read` (every role); `billing:write` (owner, finance)
- **UI Route:** `/platform-invoices`, `/platform-invoices/:id`
- **How to Do the Job (Step-by-Step):**
  1. **Invoices**: filter by status (*Draft, Unpaid, Paid, Void*) and e-invoice status (*Pending, Cleared, Reported, Rejected*). Columns: number, clinic, issued, due, total.
  2. Open one: lines, subtotal, VAT, total, payments, credit notes and e-invoice data (type *standard* or *simplified*, invoice counter, UUID).
  3. Act, with a reason: **Mark paid** (a bank transfer — enter the **Transfer reference**), **Resend** (tells the clinic's Owners again, by notification and e-mail), **Retry e-invoice** (after fixing a rejection), **Void** (only an invoice never shared).
- **Expected Outcome & System Side Effects:**
  - *Mark paid*: the invoice is paid and a past-due or unpaid clinic becomes active at once.
  - A shared (cleared or reported) invoice cannot be voided — it is corrected with a credit note (US-OPS-20). A rejection shows the e-invoicing provider's message.
  - Every invoice and credit note is a ZATCA Phase 2 e-invoice (counter, previous-invoice hash, UUID, QR), through a sandbox provider until onboarding.

---

### US-OPS-19: Commerce — Bank-Transfer Subscriptions
- **User Story:**
  > *As a finance operator, I want to put a yearly or enterprise clinic on bank-transfer billing, so that clinics that do not pay by card can still subscribe.*
- **Permissions Required:** `billing:write` (owner, finance)
- **UI Route:** `/tenants/:id?tab=subscription` → **Set bank transfer**
- **How to Do the Job (Step-by-Step):**
  1. Open the clinic's **Subscription** tab and click **Set bank transfer**: plan, billing cycle and a reason.
  2. The first invoice is issued at once, due in 14 days, and sent to the Owner.
  3. When the money arrives, open the invoice and click **Mark paid** with the transfer reference (US-OPS-18).
- **Expected Outcome & System Side Effects:**
  - The clinic becomes active on the plan at once; each new period issues its invoice with a due date.
  - An invoice past its due date makes the clinic past due (no card retries), then suspended after the 14-day grace (US-SYS-09).
  - For a clinic already subscribed, the action moves its subscription to bank transfer; a different plan or cycle applies at the renewal.

---

### US-OPS-20: Commerce — Refunds and Credit Notes
- **User Story:**
  > *As a finance operator, I want to refund all or part of a clinic's payment with a proper credit note, so that refunds are correct for the clinic and for tax.*
- **Permissions Required:** `billing:refund` (owner, finance); step-up
- **UI Route:** `/subscriptions/:id` → **Payments** → **Refund**
- **How to Do the Job (Step-by-Step):**
  1. Open the subscription; in **Payments**, click **Refund** on the payment.
  2. Enter the amount (up to what is left), a reason, and your authenticator code.
- **Expected Outcome & System Side Effects:**
  - A card payment is refunded through the payment provider first; then a credit note (`PCN-YYYY-NNNNN`) is issued against the invoice and submitted as an e-invoice (*Refunded — credit note …*).
  - The payment shows *Refunded* or *Partly refunded*.

---

### US-OPS-21: Commerce — Revenue
- **User Story:**
  > *As a platform owner or finance operator, I want recurring revenue by month and plan, reconciled to the invoices issued, so that I can run the business by its numbers.*
- **Permissions Required:** `revenue:read` (owner, finance)
- **UI Route:** `/revenue`
- **How to Do the Job (Step-by-Step):**
  1. Open **Revenue**, choose the months (*From* / *To*) and a plan (or all plans), and click **Apply**.
  2. Read the latest month (MRR, ARR, ARPA, paying clinics), then each month: net new MRR (new, expansion, contraction, churn, reactivation), logo churn, revenue churn, trial conversion (trials ended / converted) and what was invoiced (net of credit notes); and the split by plan.
  3. Click **Export CSV**.
- **Expected Outcome & System Side Effects:**
  - MRR counts a yearly plan as one twelfth a month; ARR = MRR × 12; each month's movement traces back to the subscription changes and invoices behind it.

---

### US-OPS-22: A Clinic's Data Tab — Exports for the Owners
- **User Story:**
  > *As a platform operator, I want to see a clinic's exports, custom domains and data-request load in one place, and to start an export for its Owners when they ask, without ever handling the clinic's data myself.*
- **Permissions Required:** `tenants:read` to view (every role); `tenants:data_export` to export (owner, step-up)
- **UI Route:** `/tenants/:id?tab=data` (tab **Data**)
- **How to Do the Job (Step-by-Step):**
  1. Open the clinic and choose the **Data** tab.
  2. Read **Exports** (requested, by an Owner or the platform, status, downloads), **Custom domains** (status, last check) and **Data requests** — counted only, e.g. *2 open, 1 overdue*.
  3. Platform owner: click **Export for the Owners**, give a reason and enter your code.
- **Expected Outcome & System Side Effects:**
  - The clinic's Owners are told when the export is ready and download it themselves in the clinic app (US-OWN-14); the console never downloads clinic data. An export started for the Owners does not count towards their three a day.
  - The request and its reason are recorded in the platform audit log.

---

### US-OPS-23: Scheduling or Cancelling a Clinic's Deletion
- **User Story:**
  > *As a platform owner, I want to schedule the deletion of a cancelled clinic's data once the retention period has passed, so that data is not kept longer than needed — and is never deleted without the clinic's own confirmation.*
- **Permissions Required:** `tenants:delete` (owner, step-up)
- **UI Route:** `/tenants/:id?tab=data` → **Deletion** card
- **How to Do the Job (Step-by-Step):**
  1. Only a cancelled clinic can be scheduled, and only after the retention period; the card shows the earliest day (*Earliest: … (end of the retention period)*).
  2. Click **Schedule deletion**, pick the **Deletion day**, give a reason and enter your code. The clinic's Owners are told.
  3. Follow the card: the status (*Scheduled*, *Confirmed by the Owner*, *Running*, *Completed*, *Cancelled*) and the **Owner confirmation** (when, and whether an export was downloaded or the records are kept elsewhere).
  4. Until it runs, **Cancel deletion** with a reason stops it; the clinic keeps all its data.
- **Expected Outcome & System Side Effects:**
  - It runs only after an Owner confirms it (US-OWN-15), on the chosen day, in the daily run (US-SYS-13). Reactivating the clinic cancels it until it starts; while it runs, **Reactivate** is refused and the clinic stays cancelled. Reasons are 3–300 characters.
  - The history keeps every deletion with its counts (*N records removed*); a deleted clinic's page says when it was deleted.
  - Scheduling, cancelling and every deletion step are recorded in the clinic's audit log and in the platform audit log.

---

### US-OPS-24: Disabling a Clinic's Custom Domain
- **User Story:**
  > *As a platform owner, I want to switch off a clinic's custom domain at once, so that a misused or disputed domain stops serving the clinic.*
- **Permissions Required:** `tenants:domains` (owner, step-up)
- **UI Route:** `/tenants/:id?tab=data` → **Custom domains**
- **How to Do the Job (Step-by-Step):**
  1. Open the clinic's **Data** tab.
  2. In **Custom domains**, click **Disable** on the domain, give a reason and enter your code.
- **Expected Outcome & System Side Effects:**
  - The domain stops serving the clinic at once (the clinic app shows *Turned off by the platform*); the Owners are told.
  - The Owners can add it again later (US-OWN-17). The action is recorded in the platform audit log.

---

### US-OPS-25: Recording a Restore Drill
- **User Story:**
  > *As a platform owner, I want to record each time we restore a backup for practice, so that we know the backups really work and can show when that was last proven.*
- **Permissions Required:** `health:read` to view (every role); `health:drill` to record (owner, step-up)
- **UI Route:** `/health` → **Restore drills** card
- **How to Do the Job (Step-by-Step):**
  1. Restore the latest backup on a separate environment, following `docs/operations/backup-restore.md`.
  2. On **Health**, in **Restore drills**, click **Record drill**.
  3. Enter **Done on**, **Duration (minutes)**, the **Result** (*Passed* / *Failed*) and **Notes**, then enter your code.
- **Expected Outcome & System Side Effects:**
  - The card shows the last successful drill and warns when none passed in the last 90 days (*A drill is due*).
  - Do one every quarter. Each drill is recorded in the platform audit log.

---

### US-OPS-26: Seeing a Person's Clinics in Staff Search
- **User Story:**
  > *As a support operator, I want a person who works in several clinics to appear once with all their clinics, so that I help the right person and know which clinics a change affects.*
- **Permissions Required:** `support:act` (owner, support)
- **UI Route:** `/staff` (Staff search)
- **How to Do the Job (Step-by-Step):**
  1. Open **Staff search**, type an e-mail or name (at least 3 characters) and click **Search**.
  2. A person who works in more than one clinic appears once in the **People in several clinics** card: their e-mail, their clinics (e.g. *2 clinics: Smile Dental, Bright Clinic*) and *Second factor on* or *No second factor*.
  3. The results table below still lists one row per clinic, with the actions of US-OPS-07 (**Unlock**, **Send reset link**, **End sessions**).
- **Expected Outcome & System Side Effects:**
  - Names and e-mails only; never patient data.
  - **Unlock** and **Send reset link** act on the person, so they help in all their clinics; **End sessions** ends the sessions of that one clinic's row.
  - Every search and action is recorded in the platform audit log, as before.

---

### US-OPS-27: Resetting a Shared Second Factor
- **User Story:**
  > *As a support operator, I want to reset the authenticator of a person who works in several clinics, after checking who is asking, so that they can sign in again everywhere without any single clinic weakening their account.*
- **Permissions Required:** `identities:factor_reset` (owner only, spec §6 rule 31); step-up
- **UI Route:** `/staff` → **People in several clinics** card
- **How to Do the Job (Step-by-Step):**
  1. Check who is asking, following the support runbook.
  2. In **Staff search**, find the person. In **People in several clinics**, click **Reset second factor** on their row (shown when their second factor is on).
  3. Read the dialog *Reset the second factor of <e-mail>* — the authenticator stops working in all their clinics and every session ends — give the **Reason** and confirm with your code.
- **Expected Outcome & System Side Effects:**
  - *The second factor was reset. Each clinic's audit log records it.* The reset is written to the platform audit log and to the audit log of every clinic of the person.
  - Every session of the person ends, in every clinic. The person is e-mailed and sets up a new authenticator at the next sign-in where one is required.
  - Neither the clinic's **Staff** tab (US-OPS-07) nor the clinic's Owners and Admins (US-ADM-14) can reset a factor shared by several clinics; it is done here (or by the person with a recovery code).

### US-OPS-28: Giving a Design-Partner Clinic the Dermatology Module
- *(v1.34 — dermatology clinics, beta)*
- **User Story:**
  > *As a platform owner, I want to give the dermatology specialty to a design-partner clinic, so that they can try the second specialty before it is offered to everyone.*
- **Permissions Required:** `tenants:specialties`
- **UI Route:** `/tenants/:id` → **Specialties** card
- **How to Do the Job (Step-by-Step):**
  1. Open the clinic → **Specialties** → **Edit specialties** → tick **Dermatology** (beta) → save.
- **Expected Outcome & System Side Effects:**
  - The clinic receives the dermatology catalogue and starter services once (a second save adds nothing, the clinic's edits are kept); its staff see the **Skin** tab after signing in again.
  - Removing the specialty hides the module and keeps every dermatology record readable; writes are refused as *not in your plan*.
  - The public site shows Dermatology as *Early access*; sign-up does not offer it until it is moved to *available* (console → **Specialties**).

---

## 13. Persona 11: System Automated Background Services

**Persona:** Automated Background Workers & Schedulers  
**Primary Mission:** Execute deterministic, unattended processes ensuring zero communication delays, strict rate limiting, security defense, continuous audit trails, clinic isolation, and correct billing of every clinic.

---

### US-SYS-01: Automated Message Delivery Queue (BullMQ)
- **Service Responsibility:**
  > *The BullMQ message queue worker processes outgoing WhatsApp, SMS, and Email dispatches reliably with automatic retry and exponential backoff.*
- **System Execution Flow:**
  1. When a business event occurs (appointment created, invoice issued, follow-up scheduled), an event message is pushed to the Redis `messages` queue.
  2. The background worker picks up the job:
     - Verifies patient communication consent.
     - Renders dynamic template placeholders.
     - Dispatches HTTP payload to the Meta Cloud API or SMTP service.
  3. On HTTP 200: Marks status as `Sent`.
  4. On API failure: Retries up to 3 times with exponential backoff (1 min, 5 min, 15 min).
  5. Listens to delivery receipt webhooks to update status to `Delivered` and `Read`.
  6. *(v1.22)* Sends only through the clinic's own connected channel (or the platform's shared sender when the operator switched it on); with no working channel the message is marked not sent with a reason and never leaves from another clinic's account. The send queue shares its rate fairly between clinics.
  7. *(v1.22)* Creates and sends nothing for a suspended or cancelled clinic — queued messages are marked *skipped*; delivery receipts and opt-out replies are still recorded.

---

### US-SYS-02: Appointment Status & Slot Invalidation Engine
- **Service Responsibility:**
  > *Monitors active bookings, invalidates provider slot caches, and flags unconfirmed appointments.*
- **System Execution Flow:**
  1. Whenever an appointment is created, updated, rescheduled, or cancelled:
     - Identifies affected provider ID, date, and branch ID.
     - Deletes the cached availability key in Redis (`availability:provider:{id}:date:{date}`).
     - Subsequent client queries fetch fresh, locked database slots.

---

### US-SYS-03: Marketing Campaign Throttling & Dispatch Engine
- **Service Responsibility:**
  > *Dispatches bulk marketing campaigns without exceeding telecom rate limits, while enforcing business hour windows.*
- **System Execution Flow:**
  1. Reads scheduled marketing campaigns in status `Scheduled`.
  2. Checks time window (must execute between `09:00` and `21:00` local clinic time).
  3. Chunks recipients and throttles delivery to a strict **60 messages per minute** rate limit.
  4. Enforces the rule: Maximum 1 marketing message per patient per calendar day.
  5. Updates campaign statistics: Total Sent, Delivered, Read, Failed, and Opt-outs.
  6. *(v1.22–v1.23)* Pauses a running campaign while its clinic is suspended (it resumes on reactivation and is cancelled if the clinic is cancelled), and when the clinic reaches its plan's monthly message limit.

---

### US-SYS-04: Immutable Audit Trail & Change Diff Recorder
- **Service Responsibility:**
  > *Captures every database mutation, generates structured JSON change diffs, and writes immutable audit logs.*
- **System Execution Flow:**
  1. Express audit middleware intercepts write endpoints (`POST`, `PUT`, `DELETE`, sensitive reads).
  2. Captures `before` state snapshot of target database record.
  3. Executes controller and service layer logic.
  4. Captures `after` state snapshot.
  5. Calculates deep diff (`changes: { field: { old, new } }`).
  6. Redacts sensitive parameters (`password`, `token`, `secret`).
  7. Enqueues audit payload to background queue for persistence into `audit_logs` table (protected by PostgreSQL write-only trigger).

---

### US-SYS-05: Security Defense & Credential Lockout Engine
- **Service Responsibility:**
  > *Monitors authentication attempts, detects brute-force attacks, and enforces account lockouts and token rotations.*
- **System Execution Flow:**
  1. On failed login attempt:
     - Increments Redis failure counter: `failed_login:{email}` with 15-minute TTL.
  2. If failure counter reaches 5 consecutive attempts:
     - Locks the account for 15 minutes.
     - Responds with HTTP 423 (Locked).
     - Logs security event in audit trail.
  3. On token refresh request:
     - Validates 7-day opaque refresh token in Redis.
     - Rotates refresh token (issues new token, revokes old one).
     - Revokes all sessions on password reset.
  4. *(v1.23)* For a user with two-step sign-in, the session opens only after a valid authenticator or recovery code; wrong codes count toward the same lockout, and Owners and Admins without a factor can only set one up.
  5. *(v1.31)* Failures are counted per person, not per clinic: a lock-out applies in every clinic the person works in, and wrong passwords given while accepting an invitation count too. A password change or reset ends the person's sessions in all their clinics (US-ALL-10).

---

### US-SYS-06: Clinic Status Enforcement
- **Service Responsibility:**
  > *Applies each clinic's status (trialing, active, past due, suspended, cancelled) at sign-in, token refresh, every clinic request and every background job.*
- **System Execution Flow:**
  1. Reads the clinic's status from a cache kept at most 60 seconds and cleared on every change, so open sessions follow a change within a minute.
  2. **Suspended**: every change answers 403 `errors.organization_read_only` (the app shows the read-only message and keeps the form's values); reads and exports — including export requests such as the cohort export — still work and stay audited.
  3. **Cancelled**: non-Owners are refused at sign-in (`errors.organization_cancelled`) and their open sessions are revoked at once; Owners can only read and export.
  4. Background jobs (automations, campaigns, overdue invoices, waitlist expiry, cleanup) handle one clinic at a time and skip clinics that are not trialing, active or past due; incoming delivery receipts and opt-outs are still processed, and usage keeps being recorded.
  5. Forgot-password and reset stay available to anyone still allowed to sign in.
  6. A clinic can never change its own status or plan; only the platform can (console actions, the trial job and the billing run).

---

### US-SYS-07: Daily Trial Job
- **Service Responsibility:**
  > *Moves trial clinics through their end dates and sends the notices, once a day (`platform:trials` at 01:20, or by hand: `node dist/cli/trials-tick.js [--at <ISO>]`).*
- **System Execution Flow:**
  1. At its trial end date, a trialing clinic becomes **past due** (cause `trial_ended`).
  2. 7 days later (the grace) it becomes **suspended** (cause `trial_ended`): read-only, nothing deleted.
  3. Owners are notified in the bell and by e-mail 3 days before the end, on the last day and at the end of the grace; each notice names the date patient reminders stop.
  4. Each change writes a status-history row and a platform audit entry with the actor *system*.
  5. The same run expires unanswered support requests and closes support sessions past their end, anonymises leads with no clinic and no activity for 24 months, and deletes expired sign-up links and site events older than 13 months.
  6. Nothing cancels or deletes a clinic automatically, and an operator suspension is never lifted; a payment (US-OWN-10) or an operator's *Activate* (US-OPS-10) ends the trial.

---

### US-SYS-08: Usage Metering & Plan Limits
- **Service Responsibility:**
  > *Counts what each clinic uses — every day for the console, and at every creation for the clinic's plan limits.*
- **System Execution Flow:**
  1. A daily run writes one usage row per clinic and day: users, active users, providers, branches, patients, appointments, messages per channel (WhatsApp, SMS, e-mail), documents and stored bytes. A rerun never duplicates a row and a missed day is filled on the next run.
  2. The console shows these figures in the Clinics list, the clinic's *Usage* tab and the overview's limit tiles.
  3. On every creation that counts — a user (an invitation, a reactivation or switching on *Is Provider* count too), a provider, a branch, a message, a stored file — the limit check and the creation happen together. Beyond the effective limit (a live override, else the plan's) the request is refused with `errors.plan_limit_reached`, the limit, allowed, used and the upgrade hint.
  4. Owners are notified once a month when a limit reaches 80 % and 100 %. At the monthly message limit, manual messages, campaigns and most automations stop; confirmations and reminders through the clinic's own channel are counted and never blocked (through the platform's shared sender they continue to 110 %, then are skipped).
  5. Support-session and platform actions never count toward limits and are never a clinic's "last activity". A lower limit never deactivates or deletes anything.

---

### US-SYS-09: Hourly Subscription Billing Run
- **Service Responsibility:**
  > *Renews, retries, warns and suspends on schedule so every clinic is billed correctly — `billing:tick` at minute 5 of every hour under one lock (by hand: `node dist/cli/billing-tick.js [--at <ISO>]`).*
- **System Execution Flow (every step is safe to repeat):**
  1. **Renewals**: at the period end, charges the saved card for the next period's invoice; success starts the next period and issues a paid invoice. A subscription set to cancel ends instead (no charge, clinic cancelled); a scheduled plan or cycle change takes effect. Bank transfer: issues the period's invoice, due in 14 days.
  2. **Failures**: a failed charge makes the subscription and the clinic past due (cause `payment_failed`) and notifies the Owners in the bell and by e-mail with *Pay now*.
  3. **Retries**: on days 1, 3 and 7 after the first failure the card is charged again and the Owners are told the result; a hard decline (expired, lost or stolen card, closed account) stops the retries and asks for a new card.
  4. **Grace**: the Owners are warned the day before the 14-day grace ends; when it ends unpaid, the subscription becomes *unpaid* and the clinic suspended (read-only, nothing deleted). An operator suspension is never lifted or overridden.
  5. **Bank transfer**: an invoice past its due date makes the clinic past due (no retries) and follows the same grace.
  6. **Card expiry**: Owners are reminded 30 and 7 days before the saved card expires.
  7. **E-invoices**: pending invoices and credit notes are submitted to the e-invoicing provider again.
  8. Logs `billing.run` with its counts; each charge, failure and clinic status move has its own log event. Every notice is sent once.

---

### US-SYS-10: Payment Gateway Callbacks
- **Service Responsibility:**
  > *Accepts payment results from the payment gateway safely: signature first, recorded once, confirmed with the gateway.*
- **System Execution Flow:**
  1. The gateway calls `POST /api/v1/webhooks/payments/:provider` (no sign-in token).
  2. The signature is checked over the raw body before anything is read; a wrong signature answers 401, is recorded, and changes nothing.
  3. The event is recorded once by provider and event id: a repeat answers *duplicate* and changes nothing; a callback whose handling failed is handled again when the gateway retries.
  4. The payment is read back from the gateway — the callback body is never trusted, and the Owner's return to the app is never proof — and only then are the subscription, the invoice and the clinic's status updated.
  5. A second successful payment of an invoice already paid (for example from two tabs) is refunded at once.
  6. Card numbers and security codes never reach the system; only a token reference, brand, last four digits and expiry are kept. Each callback logs `billing.callback` with its outcome (*applied, ignored, duplicate, rejected, failed*).
  7. Sandbox phase: `PAYMENT_GATEWAY=sandbox` serves a test payment page with one button per test card and turns the choice into a signed callback through the same code; production refuses the sandbox unless explicitly allowed, and `none` turns card payment off.

---

### US-SYS-11: Row-Level Security Isolation
- **Service Responsibility:**
  > *Keeps every clinic's data apart in the database itself, even if a query forgets to filter by clinic.*
- **System Execution Flow:**
  1. Every table holding clinic data has forced row-level rules on `organization_id`; child tables get the value from their parent automatically.
  2. The app connects as `clinic_app`, which cannot bypass the rules. Each request and each per-clinic job step sets its clinic for its own transaction only, never for the pooled connection.
  3. With no clinic set, a protected table returns nothing and refuses writes; a write carrying another clinic's id is refused.
  4. Cross-clinic work (console metadata reads, usage counting, webhook routing, provisioning, seeding) uses a separate bypass role through one helper, and every use is recorded.
  5. `node dist/cli/rls-check.js` verifies that every clinic table has forced rules; architecture tests fail on a table that is neither covered nor on the exempt list.

---

### US-SYS-12: Production Logging
- **Service Responsibility:**
  > *Writes structured, privacy-safe log lines for every request, job and event, so that any user's problem can be traced from a short reference.*
- **System Execution Flow:**
  1. Every line is JSON with service, environment and version, plus — when known — the request reference, user, clinic, operator and support-session marker.
  2. An unexpected error answers with a short `reference` that the screen shows; support finds the whole request from it.
  3. Personal data is masked before anything is written: e-mails, phone numbers, national IDs, card numbers, tokens, message content, codes and names.
  4. Every outside call (WhatsApp, SMS, e-mail, Meta, file storage, error tracking) and every background job is timed and logged; a heartbeat line every 60 seconds shows the service is alive.
  5. An optional self-hosted log store and screens (Loki, Alloy, Grafana) add day-one alerts — for example an error spike or logs that stop arriving — with 30-day default retention.
  6. Platform owners prove the whole chain with the console's logging drill (US-OPS-14). Operational logs are not the audit log: they hold no patient records and are kept only for a limited time.

---

### US-SYS-13: Daily Tenant-Lifecycle Run
- **Service Responsibility:**
  > *Expires exports, sends deletion and data-request reminders, runs confirmed deletions and re-checks custom domains, once a day (`platform:lifecycle` at 01:40, or by hand: `node dist/cli/lifecycle-tick.js [--at <ISO>]`).*
- **System Execution Flow (each step runs on its own):**
  1. **Exports**: an export expires 24 hours after it is ready; its archive is removed after 7 days.
  2. **Deletion reminders**: Owners are reminded 30, 7 and 1 days before a scheduled deletion; a reminder missed (a day without a run, or a day chosen fewer than 30 days ahead) is sent on the next run, once.
  3. **Deletions**: a confirmed deletion whose day has come runs inside the clinic's own context — only while the clinic is still cancelled — stored files first, then every content table in a fixed children-first order (a row before the rows it points to). Each step is checkpointed, so a failed run resumes where it stopped on the next run; the start and the end are in the clinic's audit log.
  4. Staff accounts are anonymised (names and phone cleared, e-mail replaced, password removed) and their sessions revoked — *(v1.31)* a person who also works in another clinic keeps their sign-in, which is anonymised only after their last clinic; the organisation is kept as a *deleted* tombstone with its audit logs and its platform records (status history, subscriptions, platform invoices, usage).
  5. **Data requests**: Owners and Admins are reminded once a request is due within 7 days (also one recorded late) and told when it becomes overdue.
  6. **Custom domains**: a pending domain whose record has appeared becomes active (when the plan includes custom domains); an active domain whose record is missing on three days in a row is turned off and the Owners are told — a second run on the same day counts nothing more. Exports still waiting after six hours (their job was lost) are marked failed, so a new one can be asked for.
  7. One failing step — or one clinic's failure inside a step — never stops the others; every notice is sent once, and a notice that could not be written is tried again on the next run. Only one run at a time (the 01:40 run and a run by hand never overlap).

---

### US-SYS-14: Certificates on Demand for Clinic Addresses
- **Service Responsibility:**
  > *Lets the reverse proxy obtain a certificate only for an address that really belongs to a clinic.*
- **System Execution Flow:**
  1. On the first visit to an address without a certificate, the reverse proxy (Caddy) asks the API `GET /internal/tls-ask?domain=<host>`, with a shared token, before requesting a certificate.
  2. The API answers yes only for an active custom domain of a clinic that is not deleted, or for a current or former `<name>.<base domain>` address of such a clinic (a former name loads, then moves to the current one); anything else (an unknown host, a deleted clinic) is refused.
  3. `/internal/*` is never reachable from the public sites.

---

## 14. Cross-Role Collaborative Scenarios: End-to-End Walkthroughs

### Scenario A: A Patient's Emergency Visit

To demonstrate how these user stories interconnect in daily clinic operations, here is the complete journey of a patient requiring emergency dental treatment:

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                        END-TO-END PATIENT CLINIC JOURNEY                               │
├────────────────────────────────────────────────────────────────────────────────────────┤
│                                                                                        │
│ 1. RECEPTIONIST: Register Patient & Schedule Emergency Visit                           │
│    - Checks duplicate detection -> Creates patient profile                             │
│    - Books 30-min emergency slot with Dr. Sarah -> WhatsApp confirmation sent          │
│                                                                                        │
│ 2. RECEPTIONIST: Arrival & Front-Desk Intake                                           │
│    - Patient arrives -> Clicks "Check-In"                                              │
│    - Records vital signs (BP 125/82, HR 78, SpO2 98%)                                  │
│    - Patient moves to "Checked-In" on Today's Board                                    │
│                                                                                        │
│ 3. DENTAL ASSISTANT: Operatory Seating & Chairside Triage                             │
│    - Reviews medical alerts (Allergy: Penicillin)                                      │
│    - Seats patient in Dental Chair 1 -> Takes and uploads Periapical X-Ray Tooth 46    │
│                                                                                        │
│ 4. DOCTOR: Clinical Examination & Odontogram Charting                                  │
│    - Clicks "Start Visit" -> Encounter transitions to In-Progress                      │
│    - Examines Tooth 46 -> Marks deep caries on Disto-Occlusal (DO) surfaces           │
│    - Dictates symptoms ("Spontaneous throbbing pain") -> Assistant records as scribe   │
│    - Records diagnosis: K04.02 (Irreversible pulpitis)                                 │
│                                                                                        │
│ 5. DOCTOR: Procedure Execution & Condition Resolution                                  │
│    - Performs Emergency Pulpectomy & Temporary Restoration on Tooth 46                 │
│    - Records procedure -> Condition "Caries" marked Resolved                           │
│    - Creates Treatment Plan for Root Canal Treatment & Crown                           │
│    - Sets 1-week follow-up for obturation -> Completes encounter                       │
│                                                                                        │
│ 6. ACCOUNTANT / RECEPTIONIST: Checkout, Invoicing & Payment                            │
│    - Opens checkout -> Generates invoice INV-2026-00412 for Pulpectomy                 │
│    - Patient pays 50% Cash and 50% Card -> Prints each payment's receipt               │
│    - Receipts printed or saved as PDF; 1-week follow-up added to the Follow-ups list   │
│                                                                                        │
│ 7. SYSTEM BACKGROUND WORKERS:                                                          │
│    - Logs immutable audit entries with before/after diffs                              │
│    - Invalidates provider availability cache in Redis                                  │
│    - Messages the patient on the follow-up date if not yet booked                      │
│                                                                                        │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

---

### Scenario B: A Clinic From First Visit to Paid Subscription

How a new clinic finds the platform, starts on its own, brings its team in, pays, and recovers from a failed renewal (features 027–033):

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│              SCENARIO B: FROM THE PUBLIC SITE TO A PAID SUBSCRIPTION                   │
├────────────────────────────────────────────────────────────────────────────────────────┤
│                                                                                        │
│ 1. WEBSITE VISITOR (Dr. Huda, clinic owner): Finds the site                            │
│    - Opens the public site in Arabic -> "Hi, Doc." -> Explore the body                 │
│    - Head and neck -> Mouth (the dental arch) -> Gums -> Periodontics (Available)      │
│    - Her workspace assembles -> Explore your workflow: the tour on real screens        │
│                                                                                        │
│ 2. WEBSITE VISITOR: Self-service sign-up                                               │
│    - Start free trial -> /signup, specialty already filled in                          │
│    - Opens the e-mailed link within 24 h -> 14-day trial clinic created                │
│    - Sets up her authenticator -> signed in as the clinic's Owner                      │
│                                                                                        │
│ 3. OWNER: Gets the clinic ready                                                        │
│    - Onboarding checklist: profile, hours, rooms, services, billing settings           │
│    - Users -> Invite by e-mail: a receptionist and a doctor (Is Provider on)           │
│    - Both open /invite, choose passwords -> Active; the first appointment is booked    │
│                                                                                        │
│ 4. OWNER: Subscribes before the trial ends                                             │
│    - Banner "Trial — 5 days left" -> Choose a plan -> Monthly -> Subscribe             │
│    - Pays on the gateway's page (sandbox test card Visa •••• 4000)                     │
│    - Gateway callback confirmed -> clinic Active, paid tax invoice with QR code        │
│                                                                                        │
│ 5. SYSTEM: A renewal fails                                                             │
│    - Hourly billing run charges the saved card at the period end -> declined           │
│    - Subscription and clinic Past Due; Owner notified in the bell and by e-mail        │
│    - Day-1 retry declined too; the banner reads "This account is past due"             │
│                                                                                        │
│ 6. OWNER: Pays from the banner                                                         │
│    - Pay now -> Subscription -> "Pay now — amount" -> gateway page                     │
│    - Callback recorded once -> invoice Paid -> clinic Active, period dates unchanged   │
│    - Replace card, so the next renewal is charged to the new card                      │
│                                                                                        │
│ 7. PLATFORM OPERATOR / SYSTEM: Behind the scenes                                       │
│    - Lead with source "trial" linked to the clinic; the funnel counts each step        │
│    - Revenue shows "new" MRR in the first month; invoices cleared or reported          │
│    - Every console action and clinic status change written to the audit logs           │
│                                                                                        │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

---

### Scenario C: A Clinic Leaves the Platform

How a clinic that ends its subscription takes its data with it and is then deleted safely (feature 034):

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                 SCENARIO C: A CLINIC LEAVES THE PLATFORM                               │
├────────────────────────────────────────────────────────────────────────────────────────┤
│                                                                                        │
│ 1. OWNER: Cancels the subscription                                                     │
│    - Subscription -> Cancel subscription -> Cancel at period end                       │
│    - At the period end the clinic is cancelled: Owners only, read-only                 │
│                                                                                        │
│ 2. OWNER: Takes a full copy                                                            │
│    - Clinic data -> Export everything -> Preparing -> Ready (bell + e-mail)            │
│    - Download: single-use link, 5 minutes -> .tar.gz with every record and file        │
│                                                                                        │
│ 3. PLATFORM OWNER: Schedules the deletion                                              │
│    - 90 days after cancellation (retention period) -> clinic page -> Data tab          │
│    - Schedule deletion -> day, reason, fresh code -> the Owners are told               │
│                                                                                        │
│ 4. OWNER: Confirms                                                                     │
│    - Clinic data -> Deletion of the clinic -> types the address name                   │
│    - Export downloaded -> Confirm deletion (Withdraw confirmation until it runs)       │
│                                                                                        │
│ 5. SYSTEM: Reminds, then deletes                                                       │
│    - Reminders 30, 7 and 1 days before, each offering a final export                   │
│    - Daily run: files, then every table, checkpointed; staff anonymised                │
│                                                                                        │
│ 6. AFTERWARDS: Nothing left to sign in to                                              │
│    - Status Deleted: nobody can sign in; the address name is never reused              │
│    - The audit history and the platform records stay                                   │
│                                                                                        │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

---

### Scenario D: A Doctor Working in Two Clinics

How one person works in two clinics with a single account (feature 035):

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                      SCENARIO D: A DOCTOR WORKING IN TWO CLINICS                       │
├────────────────────────────────────────────────────────────────────────────────────────┤
│                                                                                        │
│ 1. OWNER OF BRIGHT CLINIC: Invites Dr. Yara, who already works at Smile Dental         │
│    - Users -> Invite by e-mail -> her usual e-mail, Doctor role, Is Provider on        │
│    - Row shows Invited (holds a plan seat)                                             │
│    - + Add User with the same e-mail is refused: "Invite them instead"                 │
│                                                                                        │
│ 2. DR. YARA: Accepts with her existing password                                        │
│    - E-mail "You are invited to join Bright Clinic" -> /invite -> Join Bright Clinic   │
│    - Usual password -> Sign in and join -> lands in Bright Clinic, now Active          │
│    - Smile Dental unchanged: still one e-mail, one password, one authenticator         │
│                                                                                        │
│ 3. NEXT SUNDAY: Signs in once                                                          │
│    - Main sign-in page -> the clinic she used last (Bright Clinic) opens               │
│    - User menu -> Switch clinic -> Smile Dental (two clicks, fresh session)            │
│    - Her Bright Clinic session on this laptop ends; both audit logs record it          │
│                                                                                        │
│ 4. IF THE SYSTEM CANNOT TELL: The clinic chooser                                       │
│    - No usable last-used clinic and two or more to open -> "Choose a clinic"           │
│    - Name, logo, her roles, state -> one click; valid once, for 5 minutes              │
│    - A clinic that asks for her code asks it, unless she gave it at this sign-in       │
│                                                                                        │
│ 5. DR. YARA: Changes her password                                                      │
│    - User menu -> Change password: the new password works in both clinics              │
│    - Her other sessions end in both clinics, on every device                           │
│    - Five wrong passwords would lock her out of both clinics, not one                  │
│                                                                                        │
│ 6. BEHIND THE SCENES: Each clinic keeps its own                                        │
│    - Roles, data and audit log stay per clinic; neither clinic sees the other          │
│    - Neither Owner can change her e-mail, password or authenticator                    │
│    - Lost authenticator -> platform support resets it once, both clinics record it     │
│                                                                                        │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

---

<a id="15-feature-updates-042-064-readiness-reception-billing-clinical-flow--e-invoicing"></a>

## 15. Feature Updates 042–064: Readiness, Reception, Billing, Clinical Flow & E-Invoicing

Feature 042 was the production readiness audit of 2026-10-25 (`docs/audits/2026-10-25-production-readiness/`); it built nothing, and its findings became features 043 onward. Features 049, 050 and 053 already have full stories above (US-OWN-18, US-REC-13, US-REC-14, US-DOC-18/19, US-ADM-16/17) and are only referenced here. Each entry below gives the story, the specification section, the walk steps and the outcome. Entry IDs run `US-UPD-01` to `US-UPD-22`.

<a id="us-upd-01"></a>

### US-UPD-01: Backups That Restore and Deploys That Stop on Failure *(feature 043, v1.41)*
- **User Story:**
  > *As the platform operator, I want the backup image to build, the backup to be a consistent snapshot and a restore to refuse to touch a live database, so that a go-live cannot lose a clinic's data.*
- **Spec:** MVP v1.41 (audit Wave 0): §3 *Deployment & Operations Amendment* O8–O10, §7 rule 7 (medical notes), §10 *v1.41* note (one tooth notation), App. B (`BACKUP_HEARTBEAT_URL`); `specs/043-pilot-blockers/`; runbooks in `docs/operations/`
- **How to Do the Job (Step-by-Step):**
  0. Steps 1–3 have **no screen**: they are commands and runbook checks for the person who deploys (`docs/operations/backup-restore.md` and `deployment.md`). The only screen-side parts are the Expected Outcome items below.
  1. Deploy with `deploy/scripts/deploy.sh <tag>`: it builds the backup image first and stops if that fails or the backup service is not running before the API.
  2. Rehearse a restore on throw-away containers with `bash deploy/backup/rehearse-local.sh`.
  3. Restore refuses a non-empty target (unless `--force`) and the live database; afterwards it re-creates the roles and checks row-level security and row/file parity.
- **Expected Outcome:**
  - A failed backup or a low disk raises an alert (backup failed / backup missing / disk low / not ready).
  - Alerts have no screen in the clinic app: they are Grafana rules (`obs-backup-failed`, `obs-backup-missing`, `obs-disk-low`, `obs-not-ready`) checked per `docs/operations/logging.md`.
  - Screen check: with the tooth notation preference set to FDI, a tooth on a plan item or invoice line reads in FDI, never as a raw stored number (Palmer prints as FDI). A patient's **Medical notes** (field in the patient form, **Edit details**) show as an alert in the patient header, **Overview** and the patient strip.

<a id="us-upd-02"></a>

### US-UPD-02: Launch Blockers Closed — Hall-Screen Links, Webhooks, Payment Safety *(feature 044, v1.42)*
- **User Story:**
  > *As a clinic Owner, I want the hall screen to sign in with its own revocable link and the platform's payments to be applied exactly once, so that the waiting display is safe and a charge is never double-counted.*
- **Spec:** MVP v1.42 (audit Wave 1): §8 rule 26 (hall-screen links), §13 rule 22 and §25 P20/P23 (webhooks), §25 B4–B18 (payments, e-invoicing), App. B; `specs/044-launch-blockers/`
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration → Branch settings**, card **Calling patients**, choose *Table, sound and waiting-hall screen*. Under **Hall screens** type a **Screen name** and press **Add screen**. The link is shown once (*Open this link on the TV now or copy it*): press **Copy link** or **Open on this device**. The screen keeps its key in the address fragment and drops it from the address. **Remove** stops that TV within seconds (see US-REC-12).
  2. Platform console (operator, not the clinic app): a manual WhatsApp number needs its app secret; the console shows the webhook address and token (dialog *ChannelWebhookDialog*) behind a step-up.
  3. Payment safety (redelivered callbacks, upgrade charges, sandbox e-invoicing) has no screen of its own; check it in `docs/operations/billing.md`.
- **Expected Outcome:**
  - A payment and its subscription invoice are settled in one transaction; a redelivered callback answers 409 `payment_already_received`; an upgrade charge without an answer is resumed under the same key by the hourly run.
  - Sandbox e-invoicing is refused in production; a test invoice is titled *Test document*.

<a id="us-upd-03"></a>

### US-UPD-03: Three-Decimal Currencies *(feature 045, v1.43)*
- **User Story:**
  > *As an Owner of a clinic that bills in a three-decimal currency (for example KWD, BHD, OMR), I want every amount, input and total to follow that currency's digits, so that nothing is rounded to two decimals.*
- **Spec:** MVP v1.43 §12 rule 36, §19
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration → Billing settings** and choose the **Currency** (the field is locked once the clinic has issued invoices or payments; a new clinic can still change it).
  2. Enter prices, payments and discounts: every money input steps by the currency's smallest unit.
- **Expected Outcome:**
  - Money columns store three decimals; totals, segments and message placeholders format by the currency; a percentage discount keeps two decimals. Platform billing stays in SAR.

<a id="us-upd-04"></a>

### US-UPD-04: Early Arrival, Undo No-Show and Bulk Reschedule *(feature 046, v1.44)*
- **User Story:**
  > *As a receptionist, I want to check in a patient who comes on another day, undo a wrong no-show and move a whole doctor's day when the doctor is away, so that the board stays true.*
- **Spec:** MVP v1.44 §8 rules 28–31, §9 rule 25 (*Reception Decisions Amendment*, §8); `specs/046-reception-visit-decisions/`
- **How to Do the Job (Step-by-Step):**
  1. Open the appointment of another day and press **Check in**. The dialog **Please confirm** warns that checking in now moves it to today at the current time and the patient pays first. Press **Check in today**; there is no *Let in without payment*.
  2. Press **No-show** on an appointment that has not started: the dialog asks, press **Mark no-show**. On a no-show appointment press **Undo no-show**; it returns to Scheduled and the patient's no-show count drops.
  3. In **Appointments**, view **Day** by doctor and press **Reschedule day** in that doctor's column. Under **What to do** choose **Move** (**To doctor** / **To day**) or **Cancel** (with **Reason for cancelling**); tick **Tell the patients** to message them; press **Check**, then **Move n** (or **Cancel n**). Appointments that do not fit show under **Does not fit** and stay for you.
- **Expected Outcome:**
  - Each moved appointment is audited on its own; one notice per doctor; a date move clears the daily ticket. A reopened visit no longer moves its appointment, and the timeline shows *Edited*.

<a id="us-upd-05"></a>

### US-UPD-05: Staff Limited to Their Branches *(feature 047, v1.45)*
- **User Story:**
  > *As an Admin, I want to limit a staff member to named branches and let them switch between those, so that staff see only the branches they work in.*
- **Spec:** MVP v1.45 §6 rule 35, §21 *Branch access*; `specs/047-branch-access/`
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration → Users Management**, press **Edit details** on the user, and choose **Branches** and **Default branch** (*Where the user starts after signing in*; it must be one of the chosen branches).
  2. The member sees the header **Branch** switcher only with two or more branches; the choice is remembered and applies to the calendar, waiting list and follow-ups.
- **Expected Outcome:**
  - Owner, Admin and Accountant reach all branches (`branches:access_all`); others get 404 for another branch's appointment, visit, invoice or payment. Patients stay clinic-wide.

<a id="us-upd-06"></a>

### US-UPD-06: Registration Polish *(feature 048, v1.46)*
- **User Story:**
  > *As a receptionist, I want gender to be a required figure choice, a future birth date to be refused and the queue to read «قائمة الانتظار», so that registration is faster and consistent.*
- **Spec:** MVP v1.46 §7 rules 12 and 15, §8 rule 18, §21 Patient 6–7
- **How to Do the Job (Step-by-Step):**
  1. Open **Patients → New patient** (or **Register and book** / **Register and check in**) and, under **Gender**, pick **Male** or **Female** (each shows a figure; none is preselected; required in the quick **Register a new patient** dialog).
  2. In **Date of Birth** the calendar stops at today; typing a later date and saving shows *Date of birth cannot be after today*.
  3. In Arabic, check the Today card, the top-bar queue button («قائمة انتظار اليوم») and the billing checkbox «الدفع قبل الدخول إلى قائمة الانتظار» read «قائمة الانتظار» (the booking waitlist stays «قائمة انتظار الحجز»).
- **Expected Outcome:**
  - A future birth date is refused in the form and by the server (against the clinic's day); the photo avatar falls back to the figure; Arabic uses «قائمة الانتظار».

<a id="us-upd-07"></a>

### US-UPD-07: Setup Readiness, Reception Money, Prescriptions *(features 049, 050, 053)*
- **See:** US-OWN-18 (feature 049, §5 SR1–SR9), US-REC-13 and US-ACC-06 (feature 050, §12 rules 22, 25, 37, §20), US-DOC-18, US-DOC-19, US-REC-14, US-ADM-16, US-ADM-17 (feature 053, §28).

<a id="us-upd-08"></a>

### US-UPD-08: The Doctor's Visit Flow — Services Linked to a Diagnosis *(feature 051, v1.49)*
- **User Story:**
  > *As a doctor, I want one Open / Close button on the board, a Diagnosis section and services linked to a diagnosis, so that the visit reads as a record.*
- **Spec:** MVP v1.49 §5, §8 rules 18 and 27, §9 rules 8, 10, 16, 21, 26–27, §21 Encounter 5–11
- **How to Do the Job (Step-by-Step):**
  1. On the waiting table (**Today**) click **Open visit** on the patient's row (it starts, reopens or opens for reading). The doctor's list filters are **Open**, **Closed visits** and **All** (also *Show closed visits (n)*). To finish, click **Close visit**; the dialog *Close this visit?* asks for confirmation.
  2. In the visit's **Diagnosis** section record complaint, signs and symptoms, notes and diagnoses; earlier diagnoses of the patient can be linked.
  3. In **Services** press **Add procedure** and pick the diagnosis (**Linked to**) for each service; quantity above 1 on a toothed service is one per tooth.
  4. In **Visits** (the visit history section) the current visit is first, with an upload for an X-ray on each row.
- **Expected Outcome:**
  - If the Owner switched on **Services need a diagnosis** (Administration → Organization Settings), a service without one is refused; a diagnosis with linked services cannot be removed (409).
  - The **Visits** section shows the patient's visit history with an X-ray upload per row.

<a id="us-upd-09"></a>

### US-UPD-09: Sending the Bill to the Desk — Insurance or Cash *(feature 052, v1.50)*
- **User Story:**
  > *As a doctor, I want to send the visit's bill to the desk as an insurance or a cash bill and again after more work, so that the desk collects exactly what I did.*
- **Spec:** MVP v1.50 §8 rules 21 and 27, §9 rules 9, 21, 23, 28, §12 rules 13, 14, 16, 19, 27, 29, 35, 38–39, §21 Encounter 2, Billing 24–31; permission `invoices:send`
- **How to Do the Job (Step-by-Step):**
  1. In the visit's **Services** section click **Send insurance bill** or **Send cash bill** (**Send bill** when the patient has no insurance). On a draft invoice the **Bill as** control switches between *Patient's coverage* and *Cash*.
  2. After more work, click **Send again**: unbilled work makes a supplementary draft; a closed visit cannot be re-sent. The warning *Services not on the bill: n* shows when something was added after sending.
  3. The chip (*Bill sent — …*) shows the state; **Open invoice** goes to it; the **Collected by** column shows who took each payment.
- **Expected Outcome:**
  - When nothing is billable the answer names the reason (covered by a plan, paid at check-in, free follow-up, no fee). An issued invoice stops a visit's cancellation (409). The clinic's **Free follow-ups in the window** is set in Administration → Organization Settings.

<a id="us-upd-10"></a>

### US-UPD-10: Follow-Up Policy *(feature 054, v1.54)*
- **User Story:**
  > *As an Owner, I want the follow-up window and allowance decided on each arrival and fixed with the first consultation, so that free follow-ups are fair and predictable.*
- **Spec:** MVP v1.54 §5, §8 rules 18/21/22, §9 rules 23–24, §12 rules 14/27/28/33, §19; `specs/054-follow-up-policy/`
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration → Billing settings**, card **Follow-up policy**: set the days (1–365), **Follow-ups in the window** (1–20 or *No limit*) and the fee, then press **Save follow-up policy** (the item *Set the follow-up policy* leaves the Finish setup list).
  2. On arrival the card shows the visit category and a note naming the basis (for example the consultation date and follow-ups used).
- **Expected Outcome:**
  - The category is decided once in the arrival's own transaction and copied to the visit; treatment sessions never count; a closed case needs a new consultation.

<a id="us-upd-11"></a>

### US-UPD-11: Treatment Sessions *(feature 056, v1.56)*
- **User Story:**
  > *As a doctor, I want to say how many sessions a plan needs and link visits to it, so that sessions are not charged as new consultations.*
- **Spec:** MVP v1.56 §8, §9, §11 rules 17–19, §12, §19
- **How to Do the Job (Step-by-Step):**
  1. On the treatment plan page, in the **Sessions** card press **Expected sessions** and enter a whole number 1–50 (**Medical reason** is required when raising it after the plan is accepted).
  2. Press **Book session**, or choose the plan in the booking dialog or **Walk-in check-in**; the Today card shows *Session n of N planned*.
- **Expected Outcome:**
  - An appointment linked to an open plan arrives as a *treatment session* with a zero consultation fee; the session list is computed from the plan.

<a id="us-upd-12"></a>

### US-UPD-12: Pricing Agreement for a Plan *(feature 057, v1.57)*
- **User Story:**
  > *As a doctor, I want to agree a fixed price with the patient when the plan is accepted, in full or by phase, so that the invoices follow the agreement.*
- **Spec:** MVP v1.57 §11 rules 20–22, §12 rule 41, §19
- **How to Do the Job (Step-by-Step):**
  1. Open **Treatment plans** and the plan, then click **Accept plan**. In the dialog "Accept plan" choose **Pricing**: *Per session* (default) or *Fixed price*.
  2. For *Fixed price* enter **Agreed price, before VAT** (it may differ from the item total) and choose **Billing**: *Full amount* or *By phase*. By phase, the phase amounts must add up to the agreed price ("Phase amounts add up to X of Y").
  3. Click **Invoice plan…**: with *Full amount* use **Bill full amount**; by phase use **Bill {phase name}**. The invoice is cash only and has one *Plan agreement* line for the agreed amount less what was already billed.
- **Expected Outcome:**
  - The **Agreement** card shows *Agreed price (before VAT)*, *Billed so far (before VAT)*, *VAT billed so far*, *Total billed (including VAT)* and *Remaining to bill (before VAT)*, net of credit notes. Billing above the agreement is refused (409 `plan.agreement_exceeded`). Plans accepted before v1.57 stay per session.

<a id="us-upd-13"></a>

### US-UPD-13: Approval of Additional Cost *(feature 058, v1.58)*
- **User Story:**
  > *As a doctor, I want the patient's consent and the financial approval before extra work is billed, so that no cost is charged unapproved.*
- **Spec:** MVP v1.58 §11 rules 23–26, §12 rule 41 (v1.58 entry: additional costs are billed only when approved), §19, §20 (`additional_costs`)
- **How to Do the Job (Step-by-Step):**
  1. The doctor opens the plan (accepted or in progress), finds the **Additional costs** card and clicks **Request additional cost**; enter the amount and the medical reason, then **Send request**. Status: *Waiting for the patient*.
  2. A doctor (own plan), the Receptionist or the Owner clicks **Record consent** and clicks **Record**, naming who consented and who recorded. Status: *Waiting for approval*. A refusal makes it *Rejected*.
  3. An Owner or Accountant opens **Billing → Pending approvals** and clicks **Approve** or **Reject**. The request can be withdrawn (**Withdraw**) by the requester or an Owner; one not decided 30 days after consent becomes *Expired*.
- **Expected Outcome:**
  - Approval adds the work to the plan (per session: a planned item; fixed: a new agreement version). Work under an unapproved request is left out of the visit's bill. Every step is audited and notified.

<a id="us-upd-14"></a>

### US-UPD-14: A Doctor Reopens Their Own Visit *(feature 059, v1.59)*
- **User Story:**
  > *As a doctor, I want to reopen my own completed visit at any time, so that I can correct my record.*
- **Spec:** MVP v1.59 §9 rules 9 and 25 (the reason is §9 rule 30, v1.61.2); §12 rule 39 for work added after a reopen
- **How to Do the Job (Step-by-Step):**
  1. As the doctor, on the home page open the waiting table and choose the **Closed visits** filter (or open the completed visit page).
  2. Click **Reopen visit** on your own visit, type the answer to "Why is it being reopened?" (3-300 characters) and click **Reopen visit** again.
- **Expected Outcome:**
  - Toast "{name}'s visit is open again"; the visit is marked as edited after completion. Another doctor's visit answers 404; services added after the reopen go on a supplementary invoice (§12 rule 39).

<a id="us-upd-15"></a>

### US-UPD-15: Desk Bill Alerts *(feature 060, v1.60)*
- **User Story:**
  > *As a receptionist, I want a pop-up, a sound and a bell notice when a doctor sends a bill or a patient who owes arrives, so that I collect without being told.*
- **Spec:** MVP v1.60 §12 rule 40, §13 rule 23 (d), §6 rule 9
- **How to Do the Job (Step-by-Step):**
  1. As the doctor, close a visit with an amount due (or click *Send bill* on it). As the receptionist, watch for the pop-up "New bill: {patient} — {amount} {currency}" with the **Take payment** button, the **Bills to collect ({count})** card on the home page, the badge "{count} bills to collect" on **Billing → Invoices**, and the bell notice.
  2. Open **Billing → Invoices** and the **Bills to collect** tab to see every bill, with its source (*Bill sent from the visit*, *Visit closed*, *Check-in*, *Plan*, *Manual*).
  3. Turn the chime on or off with the **Bill alert sound** toggle in the account menu (top header).
- **Expected Outcome:**
  - Alerts fire on a doctor's sent bill, a visit closed with an amount due and the arrival of a patient who owes from before; the list refreshes every 30 s, and the first answer after opening the app is silent (§12 rule 40).

<a id="us-upd-16"></a>

### US-UPD-16: VAT Check at Issue *(feature 061, v1.61)*
- **User Story:**
  > *As an accountant, I want issuing to read the VAT terms again, so that a stale draft never goes out with the wrong tax.*
- **Spec:** MVP v1.61 §12 rule 42
- **How to Do the Job (Step-by-Step):**
  1. Open a draft invoice (**Billing → Invoices**) and click **Issue** (or *Issue and save payment*). If the VAT rate, the citizen exemption or a service's tax changed since the draft was made, nothing is issued (409 `invoice.vat_changed`) and the dialog shows the change ("VAT rate: X % → Y %", "The citizen exemption now applies to this patient", "The tax status of a service on this invoice changed").
  2. Click **Refresh the draft** (or **Refresh** on the invoice), then click **Issue** again: "Invoice issued".
- **Expected Outcome:**
  - A service line's tax follows its service; the issue audit entry carries the terms used.

<a id="us-upd-17"></a>

### US-UPD-17: Reliable PDF Reports *(feature 062, merged part, v1.63.16)*
- **User Story:**
  > *As any staff member printing a report in Arabic, I want every letter to print, so that a document is never missing a character.*
- **Spec:** MVP v1.63.16 §16 rule 17; `specs/062-export-quality/spec.md` (FR-070, Amendment A)
- **How to Do the Job (Step-by-Step):**
  1. In Arabic, open any report (for example an invoice or a visit) and use the **Print / Save** menu: **Print** or **Save PDF**. Do it for several different reports one after another, and double-click the button once.
- **Expected Outcome:**
  - One PDF build path resets the report fonts before each document, so the Arabic glyph map no longer leaks between documents. The rest of 062 is not merged and is not described.

<a id="us-upd-18"></a>

### US-UPD-18: Clinic E-Invoicing (ZATCA Phase 1 and 2) *(feature 063, v1.63)*
- **User Story:**
  > *As an Owner, I want the clinic's invoices and credit notes reported to ZATCA, so that the clinic complies with e-invoicing.*
- **Spec:** MVP v1.63 §12 rule 43; permissions `einvoicing:read` (Owner, Admin, Accountant) and `einvoicing:manage` (Owner only); runbook `docs/operations/einvoicing.md`
- **How to Do the Job (Step-by-Step):**
  1. As the Owner open **Administration → E-invoicing**. In the **Tax details** card fill the clinic's tax details, then in **Setup with ZATCA** follow the steps: *Tax details*, *Create the e-invoicing unit*, *Connect with the one-time code* (6 digits from the Fatoora portal), *Compliance checks*, *Production certificate*. In **Certificate and switch** turn on **E-invoicing is on for new invoices**.
  2. Issue an invoice or credit note: the signed document is built in the same transaction; the QR and a bilingual title print on the report.
  3. Follow **E-invoice documents**: *Waiting*, *Reported*, *Cleared* or *Refused* (**Retry now** on a waiting one). On a refused invoice click **Credit and reissue**.
- **Expected Outcome:**
  - A document is reported in order with retries; notices come at 20 h and 24 h and 30 and 7 days before the certificate ends. Without a valid certificate issuing is blocked (the Owner has an emergency switch). The insurer-share `split` mode answers 501 until the owner decides; the tenant export carries the signed XML.

<a id="us-upd-19"></a>

### US-UPD-19: Compact Diagnosis and the Consultation Record *(feature 064, v1.63.10)*
- **User Story:**
  > *As a doctor, I want the diagnosis panel in three columns with the photo and insurance in view, and the clinic able to require a complete record before services, so that the record is complete and quick.*
- **Spec:** MVP v1.63.10 §5 (`services_need_record`), §9 rules 16 and 31, §21 Encounter edge cases 15–16
- **How to Do the Job (Step-by-Step):**
  1. Open a visit and click the **Diagnosis** section button: the patient's photo (or gender figure) and the **File type** card (*Cash*, *Discount* or *Insurance*; with *Insurance* click **Insurance details** to read the policy, read-only) sit above; **Chief complaint**, **Signs and symptoms** and **Diagnosis** share one row on a wide screen, with the notes and **Save notes** below.
  2. As the Owner open **Administration → Settings** and turn on **Services need the consultation record**.
  3. On a visit without all three parts click the **Services** section button: it says "Before adding a service, record: the chief complaint, a sign or symptom (or "No signs or symptoms"), a diagnosis." and **Add procedure** is disabled. Record them and it is enabled.
- **Expected Outcome:**
  - The API refuses a procedure with one field failure per missing part (`chief_complaint`, `signs_symptoms`, `diagnosis`); a chronic-condition finding does not count as a diagnosis; the catalogue sign is "No signs or symptoms". The setting is off by default.

<a id="us-upd-20"></a>

### US-UPD-20: Paid Services Locked and Returns *(tester's notes, v1.63.8)*
- **User Story:**
  > *As an accountant, I want a service on an issued invoice locked and a return handled through a credit note, so that billed work is never silently changed.*
- **Spec:** MVP v1.63.8 §12 rule 44
- **How to Do the Job (Step-by-Step):**
  1. In a visit whose service is on an issued invoice (shown "Billed on invoice {number}"), try to change its price, quantity or status: 409 `procedure.billed_locked`. Notes, material and shade stay editable.
  2. Click **Request return** on that service (Services section), give the reason and click **Send request**: "Return requested - the accounts desk will decide".
  3. As the Owner, Admin or Accountant open **Billing → Return requests** and click **Approve** (or **Approve less** for a part amount; **Decline** needs a reason).
- **Expected Outcome:**
  - "Return approved - credit note {number} issued", in the same transaction. A fixed-price plan's procedures are not locked; a fully credited line frees the procedure.

<a id="us-upd-21"></a>

### US-UPD-21: Payment Receipt Ticket, Patient Statement and Cash Count *(v1.63.11–v1.63.13)*
- **User Story:**
  > *As a receptionist or accountant, I want an 80 mm receipt for each payment, a per-doctor statement and a counted cash drawer, so that money is explained and checked.*
- **Spec:** MVP §12 rule 45 (statement, v1.63.11), rule 46 (collection ticket, v1.63.12), rule 47 (cash count, v1.63.13); §20 Cash counts rows
- **How to Do the Job (Step-by-Step):**
  1. Take a payment on an invoice, then in the payment dialog click **Print ticket** (or on the invoice's payment row for a copy): an 80 mm bilingual PDF titled "Payment receipt · إيصال دفع" with the line "This is not a tax invoice · هذا ليس فاتورة ضريبية".
  2. Open the patient file, the **Billing** tab, and click **Statement**: one numbered table per doctor, a last table for invoices with no doctor, and a grand total. A doctor sees only their own tables, with no payments.
  3. As the Owner or Accountant open **Billing → Cash counts**, click **Count cash**, enter the **Counted cash** and the **Float left in the drawer**, and click **Save count**. The first count of a cashier in a branch shows "Baseline" with no expected cash and no difference; later counts show **Expected cash**, **Counted cash** and **Difference**.
- **Expected Outcome:**
  - The ticket never replaces the invoice. The statement is net of credit notes and refunds. A count changes no payment; only cash counts (card and transfer never enter custody), and a counted period is never recalculated.

<a id="us-upd-22"></a>

### US-UPD-22: Visit Documents and Visit Summaries *(v1.63.14–v1.63.15, §29)*
- **User Story:**
  > *As a doctor, I want to issue a medical report, a review notice or a doctor's report from the visit, and to list visits as summaries.*
- **Spec:** MVP v1.63.14 §29 (Visit Documents, VD1–VD13, §20 rows in §29.4); v1.63.15 §9 rule 32
- **How to Do the Job (Step-by-Step):**
  1. Open a visit (in progress, or completed today) and click **Documents** in the page header; the menu offers **Review notice**, **Medical report** and **Detailed report** (no sick leave).
  2. **Medical report** (the visit's doctor with a licence number, or Owner/Admin): edit the prefilled text (20-4000 characters), click **Issue**, then **Print** or **Save to documents**. Without a licence the issue is refused (`visit_document.license_required`).
  3. **Review notice** needs a follow-up date (else 409 `visit_document.no_follow_up`); **Detailed report**: tick the sections and up to 10 images, then **Print**.
  4. As the Owner open **Administration → Document wording** to edit the wording, tick "I confirm this wording has been reviewed" and click **Confirm this wording** (Owner only). Until then every medical report carries the mark "Sample - wording not confirmed".
  5. In the patient file's **Visits** tab, each visit shows one line under it: the diagnosis names, then a short notes excerpt (the excerpt only for the Owner, Admin or the visit's own doctor).
- **Expected Outcome:**
  - A medical report is numbered MR-YYYY-NNNNN and fixed once issued (cancel with a reason, or correct); it states it is not a sick leave. The visit list carries no raw notes.

---

## Summary of Operational Standards

### Developer workflow — database snapshot (068, MVP v1.67)

With both APIs/jobs stopped, the developer exports the local database as the migration owner using
`npm run db:snapshot:export -- --out .snapshots/dev.tar.gz` from `server/`. After pointing the owner URL at an empty,
equally migrated development/staging target, run `npm run db:snapshot:import -- --file .snapshots/dev.tar.gz`.
Counts and RLS must pass; restart the target API to clear caches. Unreadable second factors require setup again.
Production is refused, and immutable audit guards are never disabled for reset. The archive can contain personal data
and must never be committed unless the owner confirms it is fictional. See the Render/Vercel dev runbook for full help.

1. **Bilingual Parity:** Every system catalog, invoice receipt, notification template, and user interface operates seamlessly in both English and Arabic with full LTR/RTL layout mirroring.
2. **Clinical Immutability:** Once an encounter is finalized, its medical records, diagnoses, and procedures are sealed to protect legal and medical compliance.
3. **Financial Consistency:** Invoices and receipts maintain a strict double-entry balance: Gross - Discounts + Taxes = Payments + Credit Balances + Outstanding Receivables.
4. **Patient Privacy & Consent:** All communication channels strictly enforce patient consent settings and honour opt-out protocols (WhatsApp STOP) at runtime.
5. **Clinic Isolation:** Each clinic's records are kept apart in the database itself (row-level security); the operator console shows account metadata only, never patient data.
6. **Accountable Operators:** Every operator request, reads included, is written to an immutable platform audit log, and risky actions need a fresh second-factor confirmation.
7. **Nothing Deleted for Non-Payment:** A past-due, suspended or cancelled clinic keeps every record readable and exportable; paying, or an operator's reactivation, restores full access. A clinic's data is deleted only after it is cancelled, the retention period has passed, the platform owner has scheduled the deletion and an Owner has confirmed it; the clinic then becomes *deleted*, which is final *(v1.30)*.
8. **One Person, One Sign-In:** A person who works in several clinics has one e-mail, one password and one authenticator; each clinic keeps its own roles, data, sessions and audit log, a session belongs to one clinic only, and no single clinic can change or weaken the person's sign-in in the others *(v1.31)*.

## 065 — Clinic feedback

- **Reception searches for a patient.** Open Patients and enter part of a tag or at least six phone digits, with or without the country code. In the tag filter, separate complete tags with an English or Arabic comma. The gender filter offers All, Male, and Female.
- **A provider sees who is waiting.** Open the dashboard. The waiting room comes before the other work lists. The Owner can open Clinic settings for setup details and administration links.
- **An approver acts on a service return.** Open Billing → Return requests to see the pending items in your authorised branches. Approve to issue the credit note, or decline with a reason. Cash refunds follow the separate payment workflow.
- **The desk documents a free follow-up.** Complete the visit or send its bill to create a draft with the zero consultation line. Review and issue it through the ordinary invoice screen. The visit and invoice remain on record without a payment.
- **The Owner enables staff chat.** Open Clinic settings → Staff chat settings, enable chat for the clinic, and grant access to each colleague. Staff chat lists eligible colleagues across branches. Only the two participants can read their messages. Revoking either member's access stops access to that conversation and keeps its history.
