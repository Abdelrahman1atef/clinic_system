# Clinic Management System — User Stories & Operational Workflows Guide

> **Authoritative Operational Reference**
> **Scope:** Bilingual (Arabic / English) Dental & Polyclinic Management Platform
> **Architecture:** Single-tenant & Multi-branch SaaS — Express/Prisma Backend, React/Vite Frontend
> **Version Alignment:** MVP Specification v1.21 / Production System Baseline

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
4. [Persona 2: Dental Assistant / Chairside Nurse](#4-persona-2-dental-assistant--chairside-nurse)
   - [US-AST-01: Operatory Preparation & Daily Queue Inspection](#us-ast-01-operatory-preparation--daily-queue-inspection)
   - [US-AST-02: Chairside Clinical Intake Recording](#us-ast-02-chairside-clinical-intake-recording)
   - [US-AST-03: Chairside Scribing — Symptoms & Signs Documentation](#us-ast-03-chairside-scribing--symptoms--signs-documentation)
   - [US-AST-04: Chairside Periodontal Chart Recording](#us-ast-04-chairside-periodontal-chart-recording)
   - [US-AST-05: Clinical Document & Radiograph Uploading](#us-ast-05-clinical-document--radiograph-uploading)
5. [Persona 3: Doctor / Dentist / Clinical Provider](#5-persona-3-doctor--dentist--clinical-provider)
   - [US-DOC-01: Reviewing the Patient Hub & Clinical Timeline](#us-doc-01-reviewing-the-patient-hub--clinical-timeline)
   - [US-DOC-02: Starting an Encounter (Scheduled vs. Walk-In)](#us-doc-02-starting-an-encounter-scheduled-vs-walk-in)
   - [US-DOC-03: Guided Visit Execution & Clinical Step Progression](#us-doc-03-guided-visit-execution--clinical-step-progression)
   - [US-DOC-04: Interactive Dental Charting (Odontogram)](#us-doc-04-interactive-dental-charting-odontogram)
   - [US-DOC-05: Diagnostic Coding (Bilingual Catalog & ICD-10)](#us-doc-05-diagnostic-coding-bilingual-catalog--icd-10)
   - [US-DOC-06: Procedure Documentation & Condition Resolution](#us-doc-06-procedure-documentation--condition-resolution)
   - [US-DOC-07: Comprehensive Periodontal Charting & Staging](#us-doc-07-comprehensive-periodontal-charting--staging)
   - [US-DOC-08: Treatment Planning (Phased & Multi-Disciplinary)](#us-doc-08-treatment-planning-phased--multi-disciplinary)
   - [US-DOC-09: Treatment Plan Acceptance & Patient Consent](#us-doc-09-treatment-plan-acceptance--patient-consent)
   - [US-DOC-10: Follow-Up Planning & Encounter Finalization](#us-doc-10-follow-up-planning--encounter-finalization)
   - [US-DOC-11: Clinical Exchange & Research Data Export](#us-doc-11-clinical-exchange--research-data-export)
   - [US-DOC-12: Provider Earnings & Personal Productivity Review](#us-doc-12-provider-earnings--personal-productivity-review)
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
8. [Persona 6: Clinic Owner / Medical Director](#8-persona-6-clinic-owner--medical-director)
   - [US-OWN-01: Organization Identity & Legal Setup](#us-own-01-organization-identity--legal-setup)
   - [US-OWN-02: Role-Based Access Control (RBAC) Customization](#us-own-02-role-based-access-control-rbac-customization)
   - [US-OWN-03: Reopening Completed Periodontal Examinations](#us-own-03-reopening-completed-periodontal-examinations)
   - [US-OWN-04: Executive Business Intelligence & Clinic Analytics](#us-own-04-executive-business-intelligence--clinic-analytics)
   - [US-OWN-05: Cohort Data Export & Clinical Governance](#us-own-05-cohort-data-export--clinical-governance)
9. [Persona 7: Patient (Patient Journey & Experience)](#9-persona-7-patient-patient-journey--experience)
   - [US-PAT-01: Appointment Confirmation & Pre-Visit Notice](#us-pat-01-appointment-confirmation--pre-visit-notice)
   - [US-PAT-02: WhatsApp 24-Hour & 2-Hour Arrival Reminders](#us-pat-02-whatsapp-24-hour--2-hour-arrival-reminders)
   - [US-PAT-03: Digital Treatment Plan Proposal Review](#us-pat-03-digital-treatment-plan-proposal-review)
   - [US-PAT-04: Electronic Receipt Delivery & Balance Transparency](#us-pat-04-electronic-receipt-delivery--balance-transparency)
   - [US-PAT-05: Marketing Opt-Out (WhatsApp STOP Protocol)](#us-pat-05-marketing-opt-out-whatsapp-stop-protocol)
10. [Persona 8: System Automated Background Services](#10-persona-8-system-automated-background-services)
    - [US-SYS-01: Automated Message Delivery Queue (BullMQ)](#us-sys-01-automated-message-delivery-queue-bullmq)
    - [US-SYS-02: Appointment Status & Slot Invalidation Engine](#us-sys-02-appointment-status--slot-invalidation-engine)
    - [US-SYS-03: Marketing Campaign Throttling & Dispatch Engine](#us-sys-03-marketing-campaign-throttling--dispatch-engine)
    - [US-SYS-04: Immutable Audit Trail & Change Diff Recorder](#us-sys-04-immutable-audit-trail--change-diff-recorder)
    - [US-SYS-05: Security Defense & Credential Lockout Engine](#us-sys-05-security-defense--credential-lockout-engine)
11. [Cross-Role Collaborative Scenario: End-to-End Walkthrough](#11-cross-role-collaborative-scenario-end-to-end-walkthrough)

---

## 1. Introduction & Role Architecture

The Clinic Management System is a comprehensive, multi-role, bilingual healthcare platform designed to orchestrate clinical and operational workflows with medical rigor and high-speed responsiveness.

### System Roles & Permission Matrix Reference

The system enforces granular Role-Based Access Control (RBAC). Grants are resolved on every request and carry scope qualifiers (`all`, `own`, `summary`, `financial`).

| System Role | Slug | Primary Responsibilities | UI Scope & Access Gates |
| :--- | :--- | :--- | :--- |
| **Owner** | `owner` | Organization governance, legal entities, RBAC matrix, financial audits, emergency unlocks. | Unrestricted access to all modules and system actions. |
| **Admin** | `admin` | Daily clinic management, staff accounts, shifts, services, templates, marketing, audit logs. | Unrestricted branch access, user management, audit logs, price lists, communication settings. |
| **Doctor** | `doctor` | Clinical examinations, dental odontogram, periodontal charting, treatment plans, prescriptions. | Clinical records (`all` or `own`), treatment plans (`all`), own appointments, limited financial summary. |
| **Assistant** | `assistant` | Chairside assistance, vital signs recording, symptoms/signs scribing, perio probing data entry. | Clinical read, intake write (`all`), symptoms/signs write (`all`), documents upload. No billing or plan write. |
| **Receptionist** | `receptionist`| Patient registration, scheduling, waitlist, check-in, vitals intake, follow-ups, POS billing. | Patients CRUD, appointments CRUD, intake write, invoices create, payments create, messages read/send. |
| **Accountant** | `accountant` | Ledger audit, complex billing, insurance receivables, payments, refunds, cash closings, finance reports. | Invoices CRUD, payments CRUD + refunds, insurance write, financial reports. No clinical records. |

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
*(Post-payment refund: Paid -> Partially Paid / Issued / Refunded)*
```

---

## 3. Persona 1: Receptionist / Front Desk Staff

**Role Slug:** `receptionist`  
**Primary Mission:** Ensure frictionless patient arrival, schedule optimization, front-desk triage intake, immediate co-pay collection, and courteous patient messaging.

---

### US-REC-01: Quick & Comprehensive Patient Registration
- **User Story:**
  > *As a Receptionist, I want to register a new patient with their contact, demographic, emergency, and medical alert data so that they have an active clinic medical record ready for booking and care.*
- **Permissions Required:** `patients:create`
- **UI Route:** `/patients/new` or quick-action modal in `/appointments`
- **How to Do the Job (Step-by-Step):**
  1. Click **Patients** in the left sidebar, then click the **+ Register Patient** button (or click **+ Quick Patient** in the booking modal).
  2. Enter primary identification details:
     - **First Name** and **Last Name** (English and optional Arabic).
     - **Phone Number** (automatically normalized to E.164 based on clinic country code, e.g., `+20 10...` or `+966 5...`).
     - **Date of Birth** or **Age** (calculates age in real-time).
     - **Gender** (`male`, `female`).
     - **National ID / Iqama Number** (optional for identity verification).
  3. Enter medical risk flags:
     - **Allergies** (e.g., *Penicillin*, *Latex*, *NSAIDs*).
     - **Chronic Conditions** (e.g., *Hypertension*, *Type 2 Diabetes*).
     - **Current Medications**.
  4. Select **Marketing & Communication Consent**:
     - Service notices (Appointment reminders via WhatsApp/SMS): Enabled by default.
     - Marketing opt-in: Explicit checkbox with recorded source (`in_person`, `phone`, `written_form`).
  5. Click **Save Patient**.
- **Expected Outcome & System Side Effects:**
  - Patient record created with a sequential Medical Record Number (e.g., `PAT-001042`).
  - Search indexes updated; instant availability for booking.
  - Audit log records `patients:create`.

---

### US-REC-02: Duplicate Patient Detection & Resolution
- **User Story:**
  > *As a Receptionist, I want the system to alert me if a patient with matching phone, email, or National ID already exists so that I avoid creating fragmented medical records.*
- **Permissions Required:** `patients:read`, `patients:create`
- **UI Route:** `/patients/new`
- **How to Do the Job (Step-by-Step):**
  1. As you type the phone number or National ID into the registration form, the system runs an asynchronous pre-check.
  2. If a duplicate match is found, an amber alert banner displays: *"Potential duplicate patient found: [Patient Name] (MRN: PAT-000842) - Phone: [Number]"*.
  3. Click **View Existing Profile** to verify if it is the same person.
  4. If it is the same patient: Discard the new form and proceed directly to book for the existing profile.
  5. If it is a shared family phone number (e.g., parent registering a child): Confirm the unique first name and proceed with registration.

---

### US-REC-03: Appointment Booking & Slot Availability Search
- **User Story:**
  > *As a Receptionist, I want to view provider schedules, find available time slots, and schedule an appointment so that the patient is guaranteed a chair and doctor without double-booking.*
- **Permissions Required:** `appointments:create`, `appointments:read`
- **UI Route:** `/appointments`
- **How to Do the Job (Step-by-Step):**
  1. Open **Dashboard** from the sidebar, then the **Appointments** tab (2026-10-19: Dashboard, Appointments, Waitlist, Follow-ups and Visits are one place — tabs across the top). Select **Calendar View** (Day or Week) or **List View**.
  2. Select the target **Date**, **Doctor**, and **Operatory Room**.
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
- **Permissions Required:** `appointments:update`
- **UI Route:** `/today` or `/appointments`
- **How to Do the Job (Step-by-Step):**
  1. Navigate to **Today's Board** (`/today`) or the calendar.
  2. Locate the patient in the **Scheduled** column.
  3. Verify patient arrival at the front desk.
  4. Click the **Check-In** button on the appointment card.
  5. The card immediately moves to the **Checked-In** column with an arrival timestamp badge.
- **Expected Outcome & System Side Effects:**
  - Appointment transitions: `Scheduled` -> `Checked-In` (or `Confirmed` -> `Checked-In`).
  - System logs `checked_in_at` timestamp.
  - The Doctor's and Assistant's queue displays the patient in the active waiting list.

---

### US-REC-05: Front-Desk Vital Signs Intake
- **User Story:**
  > *As a Receptionist, I want to capture basic triage vitals and medical updates while the patient is in the waiting lounge so that the doctor receives a pre-triaged patient.*
- **Permissions Required:** `encounters:record_intake`
- **UI Route:** `/appointments` -> Appointment Card -> **Record Intake**
- **How to Do the Job (Step-by-Step):**
  1. On the checked-in appointment card, click **Actions (⋮)** -> **Record Intake**.
  2. In the intake dialog, record:
     - **Blood Pressure (Systolic / Diastolic)** (e.g., `120 / 80 mmHg`).
     - **Heart Rate** (e.g., `72 bpm`).
     - **Body Temperature** (e.g., `37.0 °C`).
     - **Weight (kg)** and **Height (cm)** — BMI is calculated automatically.
     - **Chief Complaint / Patient Notes** as stated by the patient.
  3. Click **Save Intake**.
- **Expected Outcome & System Side Effects:**
  - Intake data is attached to the visit record.
  - Normal ranges are checked; hypertension or fever flags appear in red badges.
  - Data seamlessly surfaces inside the doctor's Encounter screen upon opening.

---

### US-REC-06: Waitlist Management & Conversion
- **User Story:**
  > *As a Receptionist, I want to maintain a patient waitlist and convert waitlisted entries into booked appointments when cancellations occur.*
- **Permissions Required:** `appointments:create`, `appointments:update`
- **UI Route:** `/waitlist`
- **How to Do the Job (Step-by-Step):**
  1. Open **Dashboard** → **Waitlist** tab (or the *Appointment waitlist (n)* link on the dashboard's *Waiting room*).
  2. Click **+ Add to Waitlist** when a patient requests an unavailable slot:
     - Select Patient, Preferred Doctor, Preferred Day/Time range, and Urgency priority.
  3. When an existing appointment is cancelled:
     - Review the top-matching waitlist entries.
     - Click **Contact** (marks entry as `Contacted` and timestamps the contact).
     - Once the patient accepts, click **Book Now**.
     - The booking modal opens with patient and doctor pre-filled; select slot and save.
- **Expected Outcome & System Side Effects:**
  - Waitlist entry transitions from `Waiting` -> `Contacted` -> `Booked`.
  - Empty clinic chair utilization is maximized.

---

### US-REC-07: Appointment Cancellation & No-Show Tracking
- **User Story:**
  > *As a Receptionist, I want to record cancellations with specific reasons or mark no-shows so that clinic utilization and patient reliability metrics remain accurate.*
- **Permissions Required:** `appointments:update`
- **UI Route:** `/appointments` or `/today`
- **How to Do the Job (Step-by-Step):**
  1. Locate the appointment. Click **Cancel Appointment**.
  2. Select the **Cancellation Reason** (e.g., *Patient Illness*, *Doctor Rescheduled*, *Work Emergency*, *Financial*).
  3. Select **Cancelled By** (`patient` or `clinic`).
  4. Click **Confirm Cancellation**.
  5. For patients who failed to arrive after the grace period (e.g., 20 minutes past slot):
     - Click **Mark No-Show**.
- **Expected Outcome & System Side Effects:**
  - Status changes to `Cancelled` or `No-Show`.
  - For No-Shows: The patient's lifetime `no_show_count` increments by 1. If count >= 3, a warning alert badge appears on future bookings.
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
- **Permissions Required:** `invoices:create`, `payments:create`
- **UI Route:** `/billing/invoices` or `/today` -> **Checkout**
- **How to Do the Job (Step-by-Step):**
  1. On the **Today's Board** or Patient Profile, click **Checkout / Bill Patient** for a patient whose visit is `Completed`.
  2. In the invoice generation view:
     - Review procedures pulled from the doctor's completed encounter.
     - Review item pricing, tax, and applicable clinic discounts.
  3. Click **Issue Invoice** (Transitions from `Draft` -> `Issued`).
  4. Click **Record Payment**:
     - Enter amount paid.
     - Select payment method (`cash`, `credit_card`, `debit_card`, `bank_transfer`).
     - Enter reference/transaction number if paying via POS terminal.
  5. Click **Submit Payment**.
  6. Click **Print Receipt** or **Send via WhatsApp** to deliver the digital receipt.
- **Expected Outcome & System Side Effects:**
  - Invoice transitions: `Issued` -> `Paid` (or `Partially Paid`).
  - Patient outstanding balance decrements accordingly.
  - Cash ledger entry created under current receptionist's daily shift drawer.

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

## 4. Persona 2: Dental Assistant / Chairside Nurse

**Role Slug:** `assistant`  
**Primary Mission:** Maintain operatory readiness, record chairside intake, act as a clinical scribe for symptoms and signs, enter keyboard-driven periodontal probe depths, and upload dental radiographs.

---

### US-AST-01: Operatory Preparation & Daily Queue Inspection
- **User Story:**
  > *As a Dental Assistant, I want to view my doctor's upcoming queue and operatory room schedule so that instruments, trays, and patient files are pre-loaded prior to seating.*
- **Permissions Required:** `appointments:read`, `patients:read`
- **UI Route:** `/today` or `/appointments`
- **How to Do the Job (Step-by-Step):**
  1. Open **Today's Board** (`/today`).
  2. Filter by the assigned Doctor or Operatory Room.
  3. Review the next scheduled patient's medical alerts:
     - Check for red alert badges (e.g., *Latex Allergy*, *Cardiac Pacemaker*, *Anticoagulant Therapy*).
  4. Prepare specific clinical cassettes according to the procedure booked (e.g., *Composite Restoration*, *Crown Prep*, *Endodontics*).

---

### US-AST-02: Chairside Clinical Intake Recording
- **User Story:**
  > *As a Dental Assistant, I want to measure and record the patient's chairside vital signs and pain score directly in the active encounter.*
- **Permissions Required:** `encounters:record_intake`
- **UI Route:** `/encounters/:id`
- **How to Do the Job (Step-by-Step):**
  1. Open the active encounter for the seated patient.
  2. Navigate to the **Intake & Vitals** panel.
  3. Record current readings:
     - Blood pressure, pulse, temperature, oxygen saturation (SpO2).
     - **Pain Score** (Visual Analog Scale 0–10).
  4. Click **Save Intake**.
- **Expected Outcome & System Side Effects:**
  - Intake values update the active encounter record.
  - Any abnormal vital sign triggers an inline caution indicator for the treating doctor.

---

### US-AST-03: Chairside Scribing — Symptoms & Signs Documentation
- **User Story:**
  > *As a Dental Assistant, I want to record symptoms and clinical signs as dictated by the dentist during examination so that documentation is completed hands-free for the doctor.*
- **Permissions Required:** `encounters:record_findings`
- **UI Route:** `/encounters/:id` (Step 2: Examination & Findings)
- **How to Do the Job (Step-by-Step):**
  1. During the doctor's oral examination, focus on the **Examination & Findings** section.
  2. In the **Symptoms** combobox, type the keywords called out by the doctor (e.g., *Spontaneous toothache*, *Sensitivity to cold*, *Masticatory pain*).
  3. In the **Clinical Signs** field, add findings (e.g., *Deep occlusal caries*, *Tenderness to percussion (TTP)*, *Gingival swelling*, *Tooth mobility*).
  4. Tag the specific tooth number (e.g., `16` FDI / `#3` Universal) if dictated by the doctor.
  5. Click **Add Finding**.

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
- **UI Route:** `/patients/:id` (Documents tab) or inside `/encounters/:id`
- **How to Do the Job (Step-by-Step):**
  1. In the encounter or patient hub, click **Upload Document / X-Ray**.
  2. Drag and drop the image file (JPEG, PNG, TIFF, PDF ≤ 25 MB).
  3. Select **Document Category**: *Periapical X-Ray*, *Panoramic (OPG)*, *CBCT*, *Intraoral Photo*, *Consent Form*.
  4. Tag **Specific Tooth / Teeth** (e.g., Tooth 46) so the X-ray is accessible directly from the odontogram tooth card.
  5. Enter a brief description (e.g., *Post-obturation periapical radiograph*).
  6. Click **Upload**.
- **Expected Outcome & System Side Effects:**
  - File stored securely in local encrypted storage (or S3 storage driver).
  - Thumbnail generated and attached to the patient timeline and tooth history card.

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
  1. Open the **Patient Hub** via patient search (`Ctrl + K` or header search bar) or by clicking the patient on the schedule.
  2. Inspect the **Medical Alert Banner** at the top of the hub:
     - Check red badges (Allergies, Chronic Diseases, Anticoagulant warnings).
  3. Review the **Overview Tab**:
     - Recent encounter history, active treatment plans, and outstanding balance.
  4. Review the **Odontogram Tab**:
     - Visual snapshot of missing teeth, existing restorations (fills, crowns, implants, endodontic treatments).
  5. Click any individual tooth (e.g., Tooth 36) to open the **Tooth History Drawer**, showing all historical findings, procedures, and linked radiographs for that specific tooth.

---

### US-DOC-02: Starting an Encounter (Scheduled vs. Walk-In)
- **User Story:**
  > *As a Doctor, I want to start a clinical encounter for a checked-in patient or initiate an emergency walk-in visit so that I can document treatment in real time.*
- **Permissions Required:** `encounters:create`, `encounters:update`
- **UI Route:** `/today` or `/patients/:id`
- **How to Do the Job (Step-by-Step):**
  1. On **Today's Board** (`/today`), locate the patient in the **Checked-In** column.
  2. Click **Start Visit** (or from the Patient Hub, click **Start Encounter** / **Walk-in Visit**).
  3. The system creates the encounter and opens the **Guided Encounter Screen** (`/encounters/:id`).
- **Expected Outcome & System Side Effects:**
  - Encounter state: `In-Progress`.
  - Linked appointment state: `Checked-In` -> `In-Progress`.
  - Encounter start timestamp is recorded.

---

### US-DOC-03: Guided Visit Execution & Clinical Step Progression
- **User Story:**
  > *As a Doctor, I want a structured step-bar navigation during the visit so that I systematically cover chief complaint, examination, charting, procedures, and follow-up without missing legal requirements.*
- **Permissions Required:** `encounters:update`
- **UI Route:** `/encounters/:id`
- **How to Do the Job (Step-by-Step):**
  1. Step 1: **Chief Complaint & Intake**:
     - Review vitals recorded by the front desk or assistant.
     - Document patient's reason for visit in their own words.
  2. Step 2: **Examination & Clinical Findings**:
     - Record intraoral examination notes, soft tissue status, occlusion.
  3. Step 3: **Dental Charting & Diagnosis**:
     - Inspect the embedded odontogram, record current pathologies.
  4. Step 4: **Procedures Performed**:
     - Record treatments completed during today's visit.
  5. Step 5: **Treatment Plan & Follow-Up**:
     - Propose future treatment steps or schedule next recall.
  6. Step 6: **Visit Summary & Finalize**:
     - Review all entries in a single consolidated summary card.
- **Expected Outcome & System Side Effects:**
  - StepBar displays green checkmarks as sections are satisfied. Steps never block the clinician from navigating freely.

---

### US-DOC-04: Interactive Dental Charting (Odontogram)
- **User Story:**
  > *As a Doctor, I want an interactive graphical dental chart supporting Palmer, FDI, and Universal notations with 2D/3D anatomy to record tooth status, conditions, and existing restorations.*
- **Permissions Required:** `dental_chart:read`, `dental_chart:write`
- **UI Route:** `/encounters/:id` or `/patients/:id` (Chart tab)
- **How to Do the Job (Step-by-Step):**
  1. Open the Odontogram. Choose preferred notation via preferences:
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

---

### US-DOC-05: Diagnostic Coding (Bilingual Catalog & ICD-10)
- **User Story:**
  > *As a Doctor, I want to assign standardized ICD-10 diagnoses to teeth and encounters with Arabic/English search so that insurance claims and medical records are clinically valid.*
- **Permissions Required:** `encounters:update`, `clinical_catalog:read`
- **UI Route:** `/encounters/:id` (Diagnosis section)
- **How to Do the Job (Step-by-Step):**
  1. In the **Diagnoses** panel, click **+ Add Diagnosis**.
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
- **UI Route:** `/encounters/:id` (Step 4: Procedures)
- **How to Do the Job (Step-by-Step):**
  1. In the **Procedures Performed** section, click **+ Add Procedure**.
  2. Select the service from the catalog (e.g., *Class II Composite Restoration (MOD)*).
  3. Specify the treated **Tooth** (e.g., Tooth 36) and treated surfaces (`M`, `O`, `D`).
  4. Check the **Resolves Condition** box:
     - Pick the active condition on that tooth (e.g., *Caries - MOD*).
  5. Enter clinical notes: materials used, anesthesia type, batch/lot numbers, complications.
  6. Click **Save Procedure**.
- **Expected Outcome & System Side Effects:**
  - Procedure row is logged with provider ID, timestamp, and standard fee.
  - Linked tooth condition status transitions to `Resolved`.
  - Odontogram updates the visual rendering from Red (Pathology) to Blue (Completed Restoration).
  - Billable items become immediately available for invoice generation.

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
     - Select service, tooth number, quantity, and estimated cost.
  5. Click **Save Draft Plan**.
- **Expected Outcome & System Side Effects:**
  - Treatment plan status: `Draft`.
  - Total estimated cost and patient copay calculated dynamically.
  - Odontogram displays planned procedures in the "Planned Work" layer (Green indicators).

---

### US-DOC-09: Treatment Plan Acceptance & Patient Consent
- **User Story:**
  > *As a Doctor, I want to present the treatment plan to the patient, obtain signed informed consent, and activate the plan so that procedures can be scheduled.*
- **Permissions Required:** `treatment_plans:write`
- **UI Route:** `/treatment-plans/:id`
- **How to Do the Job (Step-by-Step):**
  1. Open the drafted treatment plan.
  2. Click **Present to Patient** (Transitions `Draft` -> `Presented`).
  3. Review the phases and total investment with the patient.
  4. When the patient approves, click **Accept Plan**:
     - Digital Signature Pad modal opens.
     - Patient signs using mouse, touch screen, or stylus.
     - Check informed consent confirmation.
  5. Click **Confirm Acceptance**.
- **Expected Outcome & System Side Effects:**
  - Status transitions: `Presented` -> `Accepted` -> `In Progress`.
  - Signed PDF consent document automatically generated and attached to patient documents.
  - Reception desk can now book future appointments directly linked to planned procedures.

---

### US-DOC-10: Follow-Up Planning & Encounter Finalization
- **User Story:**
  > *As a Doctor, I want to specify follow-up recall timing, complete the encounter, and lock clinical notes so that medical and legal records are tamper-proof.*
- **Permissions Required:** `encounters:update`
- **UI Route:** `/encounters/:id` (Step 5 & 6)
- **How to Do the Job (Step-by-Step):**
  1. In the **Follow-Up Decision** card:
     - Toggle: *Follow-up required: Yes*.
     - Select suggested timeframe (e.g., *1 week*, *2 weeks*, *6 months*).
     - Specify reason (e.g., *Suture removal*, *Crown cementation*, *Routine checkup*).
  2. Proceed to **Step 6: Summary & Complete**:
     - Review diagnoses, procedures, prescribed medications, and notes.
     - Resolve any soft warning indicators (e.g., unreviewed chart alert).
  3. Click **Complete Visit**.
- **Expected Outcome & System Side Effects:**
  - Encounter transitions from `In-Progress` -> `Completed`.
  - Appointment transitions from `In-Progress` -> `Completed`.
  - Clinical encounter record becomes **read-only** (immutable).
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
- **Permissions Required:** `reports:read` (scope: `summary` / own)
- **UI Route:** `/billing/income`
- **How to Do the Job (Step-by-Step):**
  1. Open **Provider Income** (`/billing/income`) from the sidebar.
  2. Select date filter (e.g., *This Month*, *Previous Month*).
  3. View breakdown:
     - Total procedures performed.
     - Gross production revenue generated.
     - Contracted commission rate and net earnings calculated.
  4. Export personal statement as PDF.

---

## 6. Persona 4: Accountant / Billing Specialist

**Role Slug:** `accountant`  
**Primary Mission:** Maintain clinic financial integrity, manage invoices and payments, reconcile insurance company claims, execute refunds/credit notes, oversee daily drawer closings, and deliver financial reports.

---

### US-ACC-01: Unbilled Visits Inspection & Invoice Generation
- **User Story:**
  > *As an Accountant, I want to review all unbilled completed encounters and generate official invoices so that no clinical revenue is lost.*
- **Permissions Required:** `invoices:read`, `invoices:create`
- **UI Route:** `/billing/invoices` -> Filter: *Visits to Invoice*
- **How to Do the Job (Step-by-Step):**
  1. Open **Billing -> Invoices** (`/billing/invoices`).
  2. Click the **Unbilled Visits** tab.
  3. Locate the completed encounter for the patient. Click **Generate Invoice**.
  4. The invoice drafting screen loads:
     - Automatically pulls all performed procedures and standard catalog prices.
     - Assigns sequential Invoice Number (e.g., `INV-2026-00412`).
  5. Click **Issue Invoice** (Transitions `Draft` -> `Issued`).
- **Expected Outcome & System Side Effects:**
  - Invoice moves to active receivables.
  - Patient balance reflects the new outstanding amount.

---

### US-ACC-02: Invoice Adjustments, Discounts & Insurance Splits
- **User Story:**
  > *As an Accountant, I want to apply promotional discounts, tax configurations, and insurance company copay splits to an invoice.*
- **Permissions Required:** `invoices:update`
- **UI Route:** `/billing/invoices/:id`
- **How to Do the Job (Step-by-Step):**
  1. Open the target draft or issued invoice.
  2. To apply a discount:
     - Click **Add Discount**. Select percentage (`%`) or fixed monetary amount (`EGP` / `SAR` / `USD`).
     - Enter authorization reason (e.g., *Family Discount*, *Seasonal Promotion*).
  3. To configure insurance claim split:
     - Select patient's registered Insurance Policy.
     - Specify patient copay percentage (e.g., `20%`) and insurer coverage (e.g., `80%`).
  4. Review recalculated:
     - Subtotal -> Discount -> Net Taxable -> VAT (if applicable) -> **Patient Share** -> **Insurer Share**.
  5. Click **Save Invoice Changes**.

---

### US-ACC-03: Multi-Method Payment Recording & Split Receipts
- **User Story:**
  > *As an Accountant, I want to record split payments across multiple payment channels (Cash, Card, Bank Transfer) and issue an official receipt.*
- **Permissions Required:** `payments:create`
- **UI Route:** `/billing/invoices/:id` or `/billing/payments`
- **How to Do the Job (Step-by-Step):**
  1. Open the issued invoice with outstanding balance. Click **+ Record Payment**.
  2. For a split payment:
     - Entry 1: Amount `500.00`, Method: `Cash`.
     - Entry 2: Amount `1,500.00`, Method: `Credit Card (Visa)`, Card Auth Reference: `TXN-98412`.
  3. Check payment date and time.
  4. Click **Submit Payments**.
  5. Click **Print Official Receipt** or export PDF receipt.
- **Expected Outcome & System Side Effects:**
  - If total matches invoice: Status transitions to `Paid`.
  - If total < invoice: Status transitions to `Partially Paid` with remaining balance tracked.
  - Payment records entered in general ledger and linked to cashier shift.

---

### US-ACC-04: Refund Processing & Credit Note Issuance
- **User Story:**
  > *As an Accountant, I want to process approved refunds or issue credit notes against cancelled treatments with an audit trail.*
- **Permissions Required:** `payments:refund`
- **UI Route:** `/billing/payments`
- **How to Do the Job (Step-by-Step):**
  1. Locate the original payment transaction. Click **Issue Refund / Credit Note**.
  2. Select refund destination:
     - **Cash / Original Card Reversal**.
     - **Patient Credit Balance** (held on file for future treatments).
  3. Enter refund amount (full or partial).
  4. Enter mandatory **Reason for Refund** (e.g., *Procedure Cancelled*, *Overpayment*, *Patient Unsatisfied*).
  5. Click **Confirm Refund**.
- **Expected Outcome & System Side Effects:**
  - Invoice status recalculated: `Paid` -> `Partially Paid` or `Refunded`.
  - Credit Note generated (e.g., `CN-2026-00042`).
  - Immutable audit entry recorded; cash drawer balance decremented.

---

### US-ACC-05: Insurer Receivables & Claim Settlement
- **User Story:**
  > *As an Accountant, I want to track outstanding insurance receivables, submit batch claims, and record bulk insurer settlement payments.*
- **Permissions Required:** `invoices:read`, `payments:create`
- **UI Route:** `/billing/receivables`
- **How to Do the Job (Step-by-Step):**
  1. Open **Billing -> Insurer Receivables** (`/billing/receivables`).
  2. View aging report of unpaid insurer claims grouped by Insurance Company (e.g., *Bupa*, *AXA*, *Tawuniya*).
  3. When an insurance remittance payment arrives:
     - Click **Record Insurer Settlement**.
     - Select Insurance Company, Bank Transfer Reference, and Total Settlement Amount.
     - Check off the individual claims covered by this bulk remittance.
     - Enter deductions / disallowed amounts with claim rejection reasons.
  4. Click **Apply Settlement**.
- **Expected Outcome & System Side Effects:**
  - Selected invoice insurer portions marked as `Paid`. Disallowed amounts adjusted or billed back to patient balance according to policy rules.

---

### US-ACC-06: End-of-Day Cash Register Closing (Cash Summary)
- **User Story:**
  > *As an Accountant, I want to reconcile physical drawer cash against recorded system payments at the end of each day and print the official shift closing statement.*
- **Permissions Required:** `payments:read`
- **UI Route:** `/billing/cash-summary`
- **How to Do the Job (Step-by-Step):**
  1. Open **Billing -> Cash Summary** (`/billing/cash-summary`).
  2. Select the branch and date (defaults to today).
  3. Review the system expected totals:
     - Expected Cash, Expected Card / POS, Expected Bank Transfers, Total Refunds.
  4. Input **Actual Cash Counted** in the register drawer.
  5. The system computes any **Cash Discrepancy** (Shortage / Overage).
  6. Enter shift handover notes. Click **Close Register & Lock Day**.
  7. Print the **Daily Cash Summary Report**.
- **Expected Outcome & System Side Effects:**
  - Day closing record archived; prevents post-dated alterations by front-desk cashiers.

---

### US-ACC-07: Financial & Revenue Reporting Analysis
- **User Story:**
  > *As an Accountant, I want to generate financial reports on revenue, collections, outstanding aging, and tax summaries to ensure clinic solvency.*
- **Permissions Required:** `reports:read` (scope: `financial`)
- **UI Route:** `/reports`
- **How to Do the Job (Step-by-Step):**
  1. Open **Reports** from the main navigation.
  2. Select report type:
     - **Revenue Report**: Billed vs. Collected by Day/Week/Month, Collection Ratio.
     - **Aged Receivables**: 30 / 60 / 90+ days overdue balances.
     - **Provider Production**: Gross revenue per doctor and department.
     - **Service Profitability**: Top revenue-generating dental procedures.
  3. Apply filters: Date Range, Branch, Doctor, Payment Method.
  4. Export reports as formatted CSV or PDF.

---

## 7. Persona 5: Clinic Administrator / Practice Manager

**Role Slug:** `admin`  
**Primary Mission:** Maintain daily practice operations, configure clinical catalogs and price lists, manage staff credentials and schedules, run targeted patient communication, and oversee quality compliance.

---

### US-ADM-01: Staff User Provisioning & Credential Governance
- **User Story:**
  > *As a Clinic Administrator, I want to create user accounts for doctors, assistants, receptionists, and accountants and assign appropriate system roles and branches.*
- **Permissions Required:** `users:create`, `users:update`, `roles:read`
- **UI Route:** `/admin/users`
- **How to Do the Job (Step-by-Step):**
  1. Navigate to **Administration -> Users** (`/admin/users`).
  2. Click **+ Add User**.
  3. Enter staff details: First Name, Last Name, Email, Phone, Employee Number.
  4. Assign **Role** (`Doctor`, `Assistant`, `Receptionist`, `Accountant`, or custom role).
  5. If user is a Doctor:
     - Toggle `is_provider: true`.
     - Enter Medical Specialty (e.g., *Orthodontics*, *Periodontics*, *Prosthodontics*).
     - Enter Professional License Number.
     - Select **Default Operatory Room**.
  6. Set temporary password (must meet complexity requirements: min 8 characters, mixed case, numbers).
  7. Click **Create User**.
- **Expected Outcome & System Side Effects:**
  - User record created; activation email or credentials dispatched.
  - User appears in branch assignment rosters.

---

### US-ADM-02: Provider Shifts & Slot Allocation Configuration
- **User Story:**
  > *As a Clinic Administrator, I want to configure doctors' working hours, days of the week, and appointment slot durations.*
- **Permissions Required:** `users:write`, `branches:read`
- **UI Route:** `/admin/users/:id` -> Schedule Tab
- **How to Do the Job (Step-by-Step):**
  1. Open the Doctor's user profile and select the **Schedule** tab.
  2. For each day of the week (Sunday through Saturday):
     - Toggle day: Active / Inactive.
     - Set **Shift Start Time** and **Shift End Time** (e.g., `09:00` to `17:00`).
     - Set **Slot Duration** (e.g., `30 minutes`, `45 minutes`).
     - Configure break times (e.g., Lunch Break: `13:00` to `14:00`).
  3. Verify that the schedule falls strictly within the branch's overall operating hours.
  4. Click **Save Provider Schedule**.
- **Expected Outcome & System Side Effects:**
  - Appointment booking calendar dynamically renders available slots according to configured shifts.

---

### US-ADM-03: Branch Working Hours & Holiday Calendar Management
- **User Story:**
  > *As a Clinic Administrator, I want to set branch operating hours, operatory rooms, and official holiday closures so that appointments cannot be booked when the clinic is closed.*
- **Permissions Required:** `branches:write`
- **UI Route:** `/admin/branch`
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration -> Branch Settings** (`/admin/branch`).
  2. In the **Working Hours** tab:
     - Set opening and closing hours per day, plus regular weekend closures.
  3. In the **Rooms** tab:
     - Add operatory rooms (e.g., *Dental Chair 1 (Surgery)*, *Dental Chair 2 (Pedo)*).
  4. In the **Holidays** tab:
     - Click **+ Add Holiday**.
     - Enter Holiday Name (e.g., *National Day Closure*, *Eid Holiday*).
     - Select Start Date and End Date (supports single-day and multi-day spans).
  5. Click **Save Settings**.
- **Expected Outcome & System Side Effects:**
  - Calendar slots for holiday dates are blocked; booking attempts on holidays trigger validation rejection.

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

---

### US-ADM-05: Clinical Catalog Customization
- **User Story:**
  > *As a Clinic Administrator, I want to manage ICD-10 diagnostic codes, symptoms, and signs in the bilingual clinical catalog.*
- **Permissions Required:** `clinical_catalog:write`
- **UI Route:** `/admin/clinical-catalog`
- **How to Do the Job (Step-by-Step):**
  1. Navigate to **Administration -> Clinical Catalog** (`/admin/clinical-catalog`).
  2. Search existing entries across 289+ seeded items.
  3. Click **+ Add Catalog Item** to create clinic-specific diagnostic entries:
     - Select Type: `Diagnosis (ICD-10)`, `Symptom`, `Clinical Sign`, `Chronic Condition`.
     - Code (e.g., `K05.21`), English Description, Arabic Description.
     - Frequently used shortcut toggle (pins to top of doctor's combobox).
  4. Click **Save Catalog Item**.

---

### US-ADM-06: Communication Templates & Automated Reminders Setup
- **User Story:**
  > *As a Clinic Administrator, I want to configure bilingual message templates and automated reminder triggers for WhatsApp and SMS.*
- **Permissions Required:** `message_templates:write`
- **UI Route:** `/admin/communication`
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration -> Communication Settings** (`/admin/communication`).
  2. In the **Templates** tab:
     - Create/edit templates for: *Booking Confirmation*, *24h Reminder*, *2h Reminder*, *Invoice Issued*, *Follow-up Due*.
     - Insert dynamic parameters: `{{patient_name}}`, `{{clinic_name}}`, `{{appointment_date}}`, `{{doctor_name}}`, `{{invoice_amount}}`.
  3. In the **Automations** tab:
     - Enable/disable 24-hour reminder job (dispatches 24 hours prior to appointment).
     - Enable/disable 2-hour reminder job.
     - Set sending window (e.g., between `09:00` and `21:00` to respect patient privacy).
  4. Click **Save Settings**.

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
- **UI Route:** `/admin/users` or `/patients` (Import Action)
- **How to Do the Job (Step-by-Step):**
  1. Click **Import Patients (CSV / Excel)**.
  2. Upload the legacy spreadsheet.
  3. Map columns to system fields: *First Name*, *Last Name*, *Phone*, *National ID*, *Date of Birth*, *Gender*, *Medical History*.
  4. Click **Preview Import**:
     - Review validation summary: Valid Rows, Rows with Warnings, Duplicate Clashes.
  5. Click **Execute Import**.
- **Expected Outcome & System Side Effects:**
  - Batch job imports patients into database with unique sequence-safe MRNs.
  - Import session stays stored with an **Undo Import** option available for 30 days.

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

## 8. Persona 6: Clinic Owner / Medical Director

**Role Slug:** `owner`  
**Primary Mission:** Exercise complete strategic, clinical, and financial governance, customize RBAC permissions, manage high-stakes compliance, and oversee multi-branch profitability.

---

### US-OWN-01: Organization Identity & Legal Setup
- **User Story:**
  > *As a Clinic Owner, I want to configure the organization's legal name, commercial tax registration, currency, official logo, and branch portfolio.*
- **Permissions Required:** `organization:write`
- **UI Route:** `/admin/org`
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration -> Organization Settings** (`/admin/org`).
  2. Update legal profile:
     - Organization Legal Name (English & Arabic).
     - Tax ID / VAT Number.
     - Default Base Currency (e.g., `EGP`, `SAR`, `AED`, `USD`).
     - Upload official clinic logo (JPEG/PNG ≤ 2 MB; automatically rendered on invoice PDFs and reports).
  3. Configure clinic specialties and voice dictation settings.
  4. Click **Save Organization Profile**.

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

---

### US-OWN-03: Reopening Completed Periodontal Examinations
- **User Story:**
  > *As a Clinic Owner or Medical Director, I want to reopen a locked periodontal exam if a clinical documentation correction is legally justified.*
- **Permissions Required:** `perio_chart:reopen`
- **UI Route:** `/patients/:patientId/perio/:examId`
- **How to Do the Job (Step-by-Step):**
  1. Open the completed, locked Periodontal Exam.
  2. Notice that regular clinicians only see a read-only view. As Owner/Admin, the **Reopen Examination** button is enabled.
  3. Click **Reopen Examination**.
  4. Enter a mandatory clinical justification reason.
  5. The exam transitions from `Completed` back to `Draft`.
- **Expected Outcome & System Side Effects:**
  - Status reverted to `Draft`.
  - High-priority audit entry recorded with owner ID and justification reason.

---

### US-OWN-04: Executive Business Intelligence & Clinic Analytics
- **User Story:**
  > *As a Clinic Owner, I want an executive dashboard displaying total clinic revenue, collection efficiency, chair occupancy rates, and patient acquisition sources.*
- **Permissions Required:** `reports:read` (scope: `all`)
- **UI Route:** `/dashboard` and `/reports`
- **How to Do the Job (Step-by-Step):**
  1. Open the **Executive Dashboard** (`/dashboard`).
  2. Inspect high-level KPIs:
     - Today's Appointments & Completion Rate.
     - Net Billed Revenue vs. Cash Collected.
     - New Patient Acquisition vs. Returning Patients.
  3. Open **Reports** (`/reports`) to evaluate branch comparison and provider production rankings.

---

### US-OWN-05: Cohort Data Export & Clinical Governance
- **User Story:**
  > *As a Clinic Owner, I want to export full clinic clinical cohorts for accreditation, research, or clinical quality assurance.*
- **Permissions Required:** `clinical_data:export_cohort`
- **UI Route:** `/admin/clinical-export`
- **How to Do the Job (Step-by-Step):**
  1. Open **Administration -> Clinical Cohort Export** (`/admin/clinical-export`).
  2. Select cohort parameters: Date span, age groups, diagnosis classifications.
  3. Choose data format: Standard HL7 FHIR archive or multi-table research bundle.
  4. Click **Initiate Secure Export**.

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
  2. Within 60 seconds, patient receives a WhatsApp notification:
     > *"Hello [Name], your appointment with Dr. [Doctor] at [Clinic] is scheduled for [Date] at [Time]. Address: [Location Link]. To reschedule or cancel, please reply to this message."*
  3. Patient confirms arrival by replying *"Yes"* or tapping an interactive quick-reply button.

---

### US-PAT-02: WhatsApp 24-Hour & 2-Hour Arrival Reminders
- **User Story:**
  > *As a Patient, I want reminder messages 24 hours and 2 hours before my appointment so that I don't forget my visit or arrive late.*
- **Channel:** Automated scheduled WhatsApp trigger
- **Patient Experience Flow:**
  1. At 24 hours prior: Patient receives reminder with preparation instructions (e.g., *Please arrive 10 minutes early; bring your ID and list of medications*).
  2. At 2 hours prior: Final alert with live GPS clinic navigation pin.

---

### US-PAT-03: Digital Treatment Plan Proposal Review
- **User Story:**
  > *As a Patient, I want to review my dental treatment plan, tooth diagram, and estimated costs on a tablet so that I can make an informed decision before signing consent.*
- **Channel:** Chairside tablet / patient presentation view
- **Patient Experience Flow:**
  1. The doctor presents the proposed treatment on the chairside screen.
  2. The patient sees the visual odontogram highlighting teeth that require treatment.
  3. Patient reviews phase-by-phase costs and available payment options.
  4. Patient signs the informed consent using digital signature on the tablet.

---

### US-PAT-04: Electronic Receipt Delivery & Balance Transparency
- **User Story:**
  > *As a Patient, I want to receive a digital copy of my invoice and payment receipt directly on my phone after checkout.*
- **Channel:** WhatsApp / Email PDF delivery
- **Patient Experience Flow:**
  1. Following checkout at reception, patient receives a digital receipt:
     > *"Thank you for visiting [Clinic]. Receipt #REC-00341 for [Amount] [Currency] has been issued. Your current balance is 0.00. Download PDF: [Secure Link]"*

---

### US-PAT-05: Marketing Opt-Out (WhatsApp STOP Protocol)
- **User Story:**
  > *As a Patient, I want to easily opt out of promotional messages by replying 'STOP' so that my communication preferences are immediately respected.*
- **Channel:** Inbound WhatsApp webhook
- **Patient Experience Flow:**
  1. Patient receives a promotional or seasonal campaign message.
  2. Patient replies: `STOP` or `إيقاف`.
  3. The system webhook immediately processes the keyword, sets `marketing_opt_in: false`, and sends an automated acknowledgment:
     > *"You have been unsubscribed from promotional updates. You will continue to receive critical appointment reminders."*

---

## 10. Persona 8: System Automated Background Services

**Persona:** Automated Background Workers & Schedulers  
**Primary Mission:** Execute deterministic, unattended processes ensuring zero communication delays, strict rate limiting, security defense, and continuous audit trails.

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

---

## 11. Cross-Role Collaborative Scenario: End-to-End Walkthrough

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
│    - Records vital signs (BP 125/82, HR 78, Pain Score 8/10)                           │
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
│    - Records diagnosis: K04.01 (Irreversible pulpitis)                                 │
│                                                                                        │
│ 5. DOCTOR: Procedure Execution & Condition Resolution                                  │
│    - Performs Emergency Pulpectomy & Temporary Restoration on Tooth 46                 │
│    - Records procedure -> Condition "Caries" marked Resolved                           │
│    - Creates Treatment Plan for Root Canal Treatment & Crown                           │
│    - Sets 1-week follow-up for obturation -> Completes encounter                       │
│                                                                                        │
│ 6. ACCOUNTANT / RECEPTIONIST: Checkout, Invoicing & Payment                            │
│    - Opens checkout -> Generates invoice INV-2026-00412 for Pulpectomy                 │
│    - Patient pays 50% Cash and 50% Credit Card -> Issues Receipt REC-00341             │
│    - Digital receipt and 1-week follow-up reminder dispatched via WhatsApp             │
│                                                                                        │
│ 7. SYSTEM BACKGROUND WORKERS:                                                          │
│    - Logs immutable audit entries with before/after diffs                              │
│    - Invalidates provider availability cache in Redis                                  │
│    - Schedules 24-hour post-op follow-up check message                                 │
│                                                                                        │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

---

## Summary of Operational Standards

1. **Bilingual Parity:** Every system catalog, invoice receipt, notification template, and user interface operates seamlessly in both English and Arabic with full LTR/RTL layout mirroring.
2. **Clinical Immutability:** Once an encounter is finalized, its medical records, diagnoses, and procedures are sealed to protect legal and medical compliance.
3. **Financial Consistency:** Invoices and receipts maintain a strict double-entry balance: Gross - Discounts + Taxes = Payments + Credit Balances + Outstanding Receivables.
4. **Patient Privacy & Consent:** All communication channels strictly enforce patient consent settings and honour opt-out protocols (WhatsApp STOP) at runtime.
