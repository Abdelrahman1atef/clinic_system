# Clinic Management System — MVP Specification v1

> **Document Version:** 1.15 (1.15 — 2026-10-01, feature 020 (front-desk intake): §9 `VisitIntake` (vital signs and body measures recorded on the appointment or in the visit; body-mass index derived), rules 17–19 (who records and reads an intake and when; the follow-up list) and their endpoints; §19 `visit_intakes` and the follow-up index; §20 Encounters *Record intake* and Follow-ups *Read*; §21 *Front-Desk Intake*) (1.14 — 2026-09-30, §7 `Patient.gender` required to register a patient (an update may omit it, never blank it)) (1.13 — 2026-09-30, patient registration follow-up to feature 017: §7 `Patient.middle_name` / `middle_name_ar` (optional second name), `date_of_birth` required to register (an update may omit it, never blank it), gender offered as male / female in the interface (the `other` value stays valid in the API for existing records), the profile shows the full age in years, months and days, and the allergy / chronic condition / medication / tag lists are picked from suggestions or typed (stored bilingually as "English / العربية")) (1.12 — 2026-09-29, feature 019 (periodontal charting, was post-MVP): §10 *Periodontal Charting* — `PerioExam`, `PerioToothReading`, `PerioSite`, rules P1–P9 (permanent teeth, skipped teeth, furcation entrances, recession-positive gingival margin and computed attachment level, per-tooth saves, summary, completion, Owner/Admin reopen, compare), endpoints; §18 Periodontal Exam states; §19 indexes; §20 Perio Chart rows; §21 Periodontal Charting edge cases; §23 note) (1.11 — 2026-09-29, feature 018 (guided visit): §9 *Encounter Flow* note and rule 16 — the encounter page presents the flow as steps (Complaint, Findings, Chart, Procedures, Plan, Summary) with completion marks that never block completion, the dental chart inline in the encounter, and a summary with soft warnings and the follow-up; no entity, endpoint, state or permission change) (1.10 — 2026-09-29, feature 017 (clinical findings): §9 `ClinicalCatalogItem` entity (per-organisation bilingual catalogue seeded with ICD-10-CM K00–K14 plus dental symptoms, signs and chronic conditions), Diagnosis `kind` / `certainty` / `catalog_item_id` / `name_ar` / `tooth_numbers`, rules 11–15 (finding kinds, snapshot, chronic condition added to the patient, assistants record symptoms and signs, catalogue search and upkeep), catalogue endpoints; §10 rule 13 (*Add to chart*); §19 catalogue indexes; §20 Clinical Catalog rows and Encounters *Record findings*; §21 Clinical Findings edge cases) (1.9 — 2026-09-29, feature 016 (advanced dental chart): §6 rule 9 — `chart_style` interface preference (basic / advanced, default basic); §10 *Chart styles* — Basic occlusal arch or Advanced side view with roots plus five-surface top view, same data (rule 7), Advanced drawing rules per work kind, condition and status, deciduous teeth aligned with their successors, always drawn with the patient's right on the viewer's left; rule 11 (display-only styles) and rule 12 (*Pick on chart*); §21 Dental chart edge cases) (1.8 — 2026-09-29, side change (time display): §6 rule 9 — `time_format` interface preference, 12-hour with AM/PM by default, 24-hour on request) (1.7 — 2026-09-29, feature 015 (workflow power tools): §5 rules 8–10 and three endpoints — several days' working hours in one change (*Copy to…*, *apply to every day with this range*), a holiday date range (one holiday per day), holidays copied from another branch, hours/holiday changes affect availability at once; §6 rules 10–11 — a password reset signs an active user in, a role may be created from another role's permissions; §8 `Waitlist.appointment_id`, rules 10–13 and two endpoints — next available slot, calendar availability, atomic self-overlap-tolerant reschedule set only by the reschedule action, booking from a waitlist entry; §10 rule 9 extended to tooth status (bulk status endpoint); §11 `TreatmentPlan.acknowledgment_document_id`, rule 3 (signed form filed from acceptance); §16 rule 14 and the per-tooth document counts endpoint; §19 index; §20 notes) (1.6 — 2026-09-27, feature 014 (workflow shortcuts): §6 `User.preferences` — per-user interface preferences (last booking source, dental chart notation, chart work view) read and changed only by the user through `/users/me/preferences`, rule 9; §20 note for the self-service route) (1.5 — 2026-09-27, feature 013 (audit bug fixes): §8 Scheduled → Checked-in (unconfirmed arrivals are checked in directly) in the transition table, diagram and §18; §7 rule 3 phone numbers compared in one canonical international form using the branch country's dialling code; §9 rule 10 unsaved notes kept through other saves and saved with *Complete visit* / *Book follow-up*) (1.4 — 2026-09-25, feature 012: §16 Document `tooth_numbers` (several teeth, X-rays and photos) replaces `tooth_number`, `archived_at` / `archived_by`, `updated_at`; rules 3, 6, 8 clarified and rules 9–13 (edit/archive/restore rights, restore, one document per file, any patient status, content-based type check); `restore` endpoint; §19 documents indexes; §20 Documents note) (1.3 — 2026-09-24, feature 011: §11 TreatmentPlan acknowledgment/cancellation/amendment fields, phase timestamps + soft delete, optional `PlannedProcedure.service_id`, `source_planned_procedure_id`, rules 2–3, 5–6, 8 clarified and rules 12–16 (price lock, encounter link, amendment, correction transition, receptionist read), `amend` + `procedures/bulk` endpoints; §18 correction transitions; §19 treatment-plan indexes) (1.2 — 2026-09-23, dental roadmap: §10 condition types, `DentalProcedureKind` + `ToothProcedure.kind`, extraction/implant status rules, Palmer display, bulk conditions; §11 `PlannedProcedure.dental_kind` + planned overlay; §12 `Service.dental_kind`) (1.1 — 2026-09-23, feature 010: §10 deciduous tooth-number storage, `ToothProcedure.deleted_at`, procedure `dental` fields)
> **Date:** 2026-09-19
> **Status:** Draft — Awaiting Review & Approval

---

## Table of Contents

1. [Product Vision & MVP Definition](#1-product-vision--mvp-definition)
2. [Tech Stack](#2-tech-stack)
3. [High-Level Architecture](#3-high-level-architecture)
4. [Domain Model Overview](#4-domain-model-overview)
5. [Module 1 — Organization & Branch](#5-module-1--organization--branch)
6. [Module 2 — Users, Roles & Permissions](#6-module-2--users-roles--permissions)
7. [Module 3 — Patient Management](#7-module-3--patient-management)
8. [Module 4 — Appointment Management](#8-module-4--appointment-management)
9. [Module 5 — Visit / Encounter Management](#9-module-5--visit--encounter-management)
10. [Module 6 — Dental Module (Specialty)](#10-module-6--dental-module-specialty)
11. [Module 7 — Treatment Plans](#11-module-7--treatment-plans)
12. [Module 8 — Billing & Payments](#12-module-8--billing--payments)
13. [Module 9 — Communication Center](#13-module-9--communication-center)
14. [Module 10 — Patient Segmentation & Marketing Consent](#14-module-10--patient-segmentation--marketing-consent)
15. [Module 11 — Reporting Dashboard](#15-module-11--reporting-dashboard)
16. [Module 12 — Documents](#16-module-12--documents)
17. [Module 13 — Audit Log](#17-module-13--audit-log)
18. [Core Workflows & State Machines](#18-core-workflows--state-machines)
19. [Database Design Overview](#19-database-design-overview)
20. [Permission Matrix](#20-permission-matrix)
21. [Edge Cases & Business Rules](#21-edge-cases--business-rules)
22. [Acceptance Criteria (MVP)](#22-acceptance-criteria-mvp)
23. [Out of Scope (Post-MVP)](#23-out-of-scope-post-mvp)
24. [Phased Execution Plan](#24-phased-execution-plan)

---

## 1. Product Vision & MVP Definition

### Vision

Build a **Clinic Management System** that starts as a complete operational platform for a **single-branch Dental Clinic**, but whose core architecture is designed from day one to scale to **Multi-Specialty Clinics**, then **Hospitals**, and ultimately a **Healthcare Network**.

### MVP Definition

> **MVP = The version that enables a small clinic to manage its entire workday from within the system, without needing any other software for the core workflow.**

The core workflow that must work end-to-end:

```
Patient → Registration → Appointment → Visit → Diagnosis / Treatment →
Treatment Plan → Invoice → Payment → Follow-up → Notification
```

### Success Criteria

The MVP is successful when a small Dental Clinic can run its full day through:

| Role         | Workflow                                                  |
| ------------ | --------------------------------------------------------- |
| Reception    | Register → Book → Confirm → Check-in                     |
| Doctor       | Open Patient → Examine → Diagnose → Treatment Plan → Procedure |
| Finance      | Invoice → Payment → Outstanding Balance                   |
| Clinic Staff | Follow-up → Reminder → Patient Communication             |
| Owner        | Dashboard → Revenue → Patients → Appointments            |

---

## 2. Tech Stack

| Layer             | Technology                | Purpose                                      |
| ----------------- | ------------------------- | -------------------------------------------- |
| **Backend**       | Node.js + Express.js      | REST API server                              |
| **Frontend**      | React                     | Single Page Application (SPA)                |
| **Database**      | PostgreSQL                | Primary relational data store                |
| **Cache**         | Redis                     | Session management, caching, rate limiting   |
| **ORM**           | Prisma *or* Knex.js       | Database migrations, queries, type safety    |
| **Auth**          | JWT + bcrypt              | Authentication & token management            |
| **Validation**    | Joi *or* Zod              | Request/input validation                     |
| **API Docs**      | Swagger / OpenAPI 3.0     | Auto-generated API documentation             |
| **File Storage**  | Local FS → S3 compatible  | Document & image uploads                     |
| **Queue**         | Bull (Redis-backed)       | Background jobs (notifications, reminders)   |
| **Testing**       | Jest + Supertest          | Unit & integration tests                     |
| **Logging**       | Winston                   | Structured application logging               |

### Key Architecture Decisions

- **Monorepo** structure with clear separation: `/server` (Express API) and `/client` (React App).
- **REST API** with versioning (`/api/v1/...`).
- **Redis** used for:
  - Session caching
  - Frequently accessed data (today's appointments, active patients)
  - Rate limiting on public endpoints
  - Background job queue (Bull)
- **PostgreSQL** with proper indexing, constraints, and migrations managed through the chosen ORM.
- **Modular backend** — each domain module is a self-contained directory with its own routes, controllers, services, repositories, and validators.

---

## 3. High-Level Architecture

```
                    ┌──────────────────────────┐
                    │     React Frontend       │
                    │   (SPA — Client Side)    │
                    └────────────┬─────────────┘
                                 │  HTTP / REST
                    ┌────────────▼─────────────┐
                    │   Express.js API Server   │
                    │      (Node.js)            │
                    └────────────┬─────────────┘
                                 │
          ┌──────────────────────┼──────────────────────┐
          │                      │                      │
   ┌──────▼──────┐       ┌──────▼──────┐        ┌──────▼──────┐
   │ PostgreSQL  │       │    Redis    │        │  File Store │
   │  (Primary)  │       │  (Cache /   │        │  (Uploads)  │
   │             │       │   Queue)    │        │             │
   └─────────────┘       └─────────────┘        └─────────────┘
```

### Backend Module Structure

```
server/
├── src/
│   ├── app.js                    # Express app setup
│   ├── server.js                 # Server entry point
│   ├── config/                   # Configuration (env, db, redis, etc.)
│   ├── middleware/               # Auth, error handling, validation, audit
│   ├── shared/                   # Shared utilities, helpers, constants
│   │
│   ├── modules/
│   │   ├── auth/                 # Authentication & authorization
│   │   ├── organization/         # Organization & Branch
│   │   ├── user/                 # Users & Roles
│   │   ├── patient/              # Patient Management
│   │   ├── appointment/          # Appointment & Scheduling
│   │   ├── encounter/            # Visit / Encounter
│   │   ├── clinical/             # Core Clinical Engine (Diagnosis, Procedures)
│   │   ├── dental/               # Dental Specialty Module
│   │   ├── treatment-plan/       # Treatment Plans
│   │   ├── billing/              # Services, Invoices, Payments
│   │   ├── communication/        # Messaging, Notifications, Templates
│   │   ├── marketing/            # Segmentation, Consent
│   │   ├── document/             # File/Document Management
│   │   ├── report/               # Reporting & Dashboard
│   │   └── audit/                # Audit Log
│   │
│   └── jobs/                     # Background job processors (Bull)
│
├── prisma/                       # (or knex/) — Migrations & schema
├── tests/
└── package.json
```

Each module follows:

```
modules/<module-name>/
├── <module>.routes.js          # Express router
├── <module>.controller.js      # Request handling
├── <module>.service.js         # Business logic
├── <module>.repository.js      # Database queries
├── <module>.validator.js       # Input validation schemas
├── <module>.constants.js       # Module-specific constants / enums
└── <module>.types.js           # JSDoc / type definitions
```

### Frontend Structure

```
client/
├── public/
├── src/
│   ├── App.jsx
│   ├── main.jsx
│   ├── api/                     # API client & endpoint definitions
│   ├── assets/                  # Static assets (images, fonts)
│   ├── components/              # Shared/reusable UI components
│   ├── hooks/                   # Custom React hooks
│   ├── layouts/                 # Page layouts (Dashboard, Auth)
│   ├── pages/                   # Route-level page components
│   │   ├── auth/
│   │   ├── dashboard/
│   │   ├── patients/
│   │   ├── appointments/
│   │   ├── encounters/
│   │   ├── dental/
│   │   ├── treatment-plans/
│   │   ├── billing/
│   │   ├── communication/
│   │   ├── reports/
│   │   ├── settings/
│   │   └── admin/
│   ├── store/                   # State management (Context / Zustand)
│   ├── utils/                   # Utility functions
│   └── styles/                  # Global styles & design tokens
├── package.json
└── vite.config.js
```

---

## 4. Domain Model Overview

### Core Entities & Relationships

```
Organization ──1:N──▶ Branch
Branch ──1:N──▶ User
Branch ──1:N──▶ Room
Branch ──1:N──▶ Service
Branch ──1:N──▶ WorkingHours
Branch ──1:N──▶ Holiday

User ──N:N──▶ Role
Role ──N:N──▶ Permission

User (Provider) ──1:N──▶ ProviderSchedule

Patient ──N:1──▶ Branch (registered at)
Patient ──1:N──▶ Appointment
Patient ──1:N──▶ Encounter
Patient ──1:N──▶ TreatmentPlan
Patient ──1:N──▶ Invoice
Patient ──1:N──▶ Document
Patient ──1:N──▶ Message
Patient ──1:1──▶ MarketingConsent

Appointment ──N:1──▶ Patient
Appointment ──N:1──▶ Provider (User)
Appointment ──N:1──▶ Room
Appointment ──N:1──▶ Branch

Encounter ──N:1──▶ Appointment
Encounter ──N:1──▶ Patient
Encounter ──N:1──▶ Provider
Encounter ──1:N──▶ Diagnosis
Encounter ──1:N──▶ Procedure
Encounter ──1:N──▶ Attachment

TreatmentPlan ──N:1──▶ Patient
TreatmentPlan ──N:1──▶ Provider
TreatmentPlan ──1:N──▶ TreatmentPhase
TreatmentPhase ──1:N──▶ PlannedProcedure

DentalChart ──1:1──▶ Patient
DentalChart ──1:N──▶ ToothRecord
ToothRecord ──1:N──▶ ToothCondition
ToothRecord ──1:N──▶ ToothProcedure

Invoice ──N:1──▶ Patient
Invoice ──N:1──▶ TreatmentPlan (optional)
Invoice ──1:N──▶ InvoiceItem
Invoice ──1:N──▶ Payment

Message ──N:1──▶ Patient
Message ──N:1──▶ User (sender)

AuditLog ──N:1──▶ User
```

### Entity Relationship Diagram (Simplified)

```mermaid
erDiagram
    Organization ||--o{ Branch : has
    Branch ||--o{ User : employs
    Branch ||--o{ Room : contains
    Branch ||--o{ Service : offers
    Branch ||--o{ Patient : registers

    User }o--o{ Role : has
    Role }o--o{ Permission : grants

    Patient ||--o{ Appointment : books
    Patient ||--o{ Encounter : visits
    Patient ||--o{ TreatmentPlan : has
    Patient ||--o{ Invoice : billed
    Patient ||--o{ Document : owns
    Patient ||--|| DentalChart : has

    Appointment }o--|| User : "provider"
    Appointment }o--|| Room : "at"
    Appointment |o--|| Encounter : triggers

    Encounter ||--o{ Diagnosis : records
    Encounter ||--o{ Procedure : performs

    TreatmentPlan ||--o{ TreatmentPhase : contains
    TreatmentPhase ||--o{ PlannedProcedure : includes

    DentalChart ||--o{ ToothRecord : maps
    ToothRecord ||--o{ ToothCondition : has
    ToothRecord ||--o{ ToothProcedure : tracks

    Invoice ||--o{ InvoiceItem : contains
    Invoice ||--o{ Payment : receives
```

---

## 5. Module 1 — Organization & Branch

### Entities

#### Organization

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   | Unique identifier                  |
| name               | String    | Required, max 255    | Organization legal name            |
| name_ar            | String    | Optional, max 255    | Arabic name                        |
| logo               | String    | Optional             | Logo file URL                      |
| email              | String    | Optional, email      | Primary contact email              |
| phone              | String    | Optional             | Primary phone number               |
| website            | String    | Optional             | Website URL                        |
| tax_id             | String    | Optional             | Tax registration number            |
| license_number     | String    | Optional             | Medical license number             |
| currency           | String    | Default: "SAR"       | Default currency code (ISO 4217)   |
| timezone           | String    | Default: "Asia/Riyadh" | Default timezone                |
| locale             | String    | Default: "ar"        | Default language                   |
| status             | Enum      | active / suspended   | Organization status                |
| subscription_plan  | String    | Optional             | For future SaaS use                |
| created_at         | Timestamp | Auto                 | Creation timestamp                 |
| updated_at         | Timestamp | Auto                 | Last update timestamp              |

#### Branch

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   | Unique identifier                  |
| organization_id    | UUID      | FK → Organization    | Parent organization                |
| name               | String    | Required, max 255    | Branch name                        |
| name_ar            | String    | Optional, max 255    | Arabic name                        |
| code               | String    | Unique per org       | Short code (e.g., "MAIN")          |
| address            | Text      | Optional             | Full address                       |
| city               | String    | Optional             | City                               |
| state              | String    | Optional             | State/province                     |
| country            | String    | Default: "SA"        | Country code (ISO 3166)            |
| phone              | String    | Optional             | Branch phone                       |
| email              | String    | Optional             | Branch email                       |
| is_main            | Boolean   | Default: false       | Is this the main/primary branch?   |
| status             | Enum      | active / inactive    | Branch status                      |
| created_at         | Timestamp | Auto                 | Creation timestamp                 |
| updated_at         | Timestamp | Auto                 | Last update timestamp              |

#### Room

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   | Unique identifier                  |
| branch_id          | UUID      | FK → Branch          | Parent branch                      |
| name               | String    | Required             | Room name (e.g., "Room 1")         |
| code               | String    | Optional             | Short code                         |
| type               | Enum      | exam / procedure / general | Room type                    |
| capacity           | Integer   | Default: 1           | Number of chairs/stations          |
| status             | Enum      | active / inactive / maintenance | Room status            |
| notes              | Text      | Optional             | Additional notes                   |
| created_at         | Timestamp | Auto                 |                                    |
| updated_at         | Timestamp | Auto                 |                                    |

#### WorkingHours

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          | Parent branch                      |
| day_of_week        | Integer   | 0-6 (Sun-Sat)        | Day of week                        |
| start_time         | Time      | Required             | Opening time                       |
| end_time           | Time      | Required             | Closing time                       |
| is_open            | Boolean   | Default: true        | Is the branch open this day?       |
| break_start        | Time      | Optional             | Break start time                   |
| break_end          | Time      | Optional             | Break end time                     |

#### Holiday

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          | Parent branch                      |
| name               | String    | Required             | Holiday name                       |
| date               | Date      | Required             | Holiday date                       |
| is_recurring       | Boolean   | Default: false       | Repeats yearly?                    |
| notes              | Text      | Optional             |                                    |

### Business Rules

1. An Organization must have at least one Branch.
2. One Branch must be marked as `is_main = true`.
3. Deleting a Branch is a soft-delete (status → inactive). Active patients/appointments prevent deletion.
4. Working hours cannot have overlapping time ranges for the same day.
5. `break_start` and `break_end` must fall within `start_time` and `end_time`.
6. Holidays override working hours for that date — no appointments can be booked on holidays.
7. Room capacity determines how many concurrent appointments can use that room.
8. *v1.7*: several days' working hours can be changed in one all-or-nothing request — **copy** a day's ranges to
   other days (each target day's ranges are replaced by copies; a target marked closed becomes open; the source day
   needs at least one open range), or **apply** an edit of one range to every range of the branch with the same
   `start_time`, `end_time`, `break_start` and `break_end`. Every resulting day must satisfy rules 4–5 or nothing
   changes; each created, changed or removed row is audited on its own.
9. *v1.7*: a holiday can be entered for a date range (`date` to `end_date`, at most 31 days): one Holiday per day with
   the same name, notes and `is_recurring`; if any day is already a holiday of the branch nothing is created and the
   clashing dates are named. Holidays can be **copied from another branch** of the same organisation: the source's
   holidays dated today or later plus its recurring ones, skipping dates the target already has (reported as
   skipped). Each created holiday is audited on its own.
10. *v1.7*: changes to working hours and holidays take effect for availability (slots, next available, calendar
    availability — §8) immediately; availability caches for the branch are cleared on every such change.

### API Endpoints

```
POST   /api/v1/organizations                     # Create organization (super admin)
GET    /api/v1/organizations/:id                  # Get organization
PUT    /api/v1/organizations/:id                  # Update organization

POST   /api/v1/branches                           # Create branch
GET    /api/v1/branches                            # List branches
GET    /api/v1/branches/:id                        # Get branch details
PUT    /api/v1/branches/:id                        # Update branch
DELETE /api/v1/branches/:id                        # Soft-delete branch

POST   /api/v1/branches/:id/rooms                 # Create room
GET    /api/v1/branches/:id/rooms                  # List rooms
PUT    /api/v1/rooms/:id                           # Update room
DELETE /api/v1/rooms/:id                           # Soft-delete room

POST   /api/v1/branches/:id/working-hours          # Set working hours
GET    /api/v1/branches/:id/working-hours           # Get working hours
PUT    /api/v1/working-hours/:id                    # Update working hours (v1.7: optional apply_to_matching — rule 8)
POST   /api/v1/branches/:id/working-hours/copy      # v1.7 — copy one day's ranges to other days (rule 8)
DELETE /api/v1/working-hours/:id                    # Remove a range

POST   /api/v1/branches/:id/holidays               # Add holiday
POST   /api/v1/branches/:id/holidays/range         # v1.7 — one holiday per day from date to end_date (rule 9)
POST   /api/v1/branches/:id/holidays/copy          # v1.7 — copy holidays from another branch (rule 9)
GET    /api/v1/branches/:id/holidays                # List holidays
DELETE /api/v1/holidays/:id                         # Remove holiday
```

---

## 6. Module 2 — Users, Roles & Permissions

### Entities

#### User

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| organization_id    | UUID      | FK → Organization    |                                    |
| branch_id          | UUID      | FK → Branch          | Primary branch                     |
| email              | String    | Required, unique     | Login email                        |
| password_hash      | String    | Required             | Bcrypt hashed password             |
| first_name         | String    | Required             |                                    |
| last_name          | String    | Required             |                                    |
| first_name_ar      | String    | Optional             | Arabic first name                  |
| last_name_ar       | String    | Optional             | Arabic last name                   |
| phone              | String    | Optional             |                                    |
| avatar             | String    | Optional             | Profile picture URL                |
| is_provider        | Boolean   | Default: false       | Is this user a clinical provider?  |
| specialty          | String    | Optional             | Medical specialty (if provider)    |
| license_number     | String    | Optional             | Professional license               |
| status             | Enum      | active / inactive / suspended |                           |
| last_login_at      | Timestamp | Optional             |                                    |
| preferences        | JSON      | Default: {}          | *v1.6* — per-user interface preferences (rule 9) |
| created_at         | Timestamp | Auto                 |                                    |
| updated_at         | Timestamp | Auto                 |                                    |

#### Role

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| organization_id    | UUID      | FK → Organization    |                                    |
| name               | String    | Required             | e.g., "Owner", "Doctor"            |
| slug               | String    | Required, unique/org | URL-safe identifier                |
| description        | Text      | Optional             |                                    |
| is_system          | Boolean   | Default: false       | System role (cannot be deleted)    |
| created_at         | Timestamp | Auto                 |                                    |

#### Permission

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| resource           | String    | Required             | e.g., "patients", "appointments"   |
| action             | String    | Required             | e.g., "create", "read", "update", "delete" |
| description        | Text      | Optional             |                                    |

#### UserRole (Join Table)

| Field    | Type | Constraints  |
| -------- | ---- | ------------ |
| user_id  | UUID | FK → User    |
| role_id  | UUID | FK → Role    |

#### RolePermission (Join Table)

| Field          | Type | Constraints      |
| -------------- | ---- | ---------------- |
| role_id        | UUID | FK → Role        |
| permission_id  | UUID | FK → Permission  |

#### ProviderSchedule

| Field          | Type    | Constraints       | Description                     |
| -------------- | ------- | ----------------- | ------------------------------- |
| id             | UUID    | PK                |                                 |
| user_id        | UUID    | FK → User         | Provider                        |
| branch_id      | UUID    | FK → Branch       |                                 |
| day_of_week    | Integer | 0-6               |                                 |
| start_time     | Time    | Required          |                                 |
| end_time       | Time    | Required          |                                 |
| slot_duration  | Integer | Default: 30       | Minutes per appointment slot    |
| is_available   | Boolean | Default: true     |                                 |

### Default Roles & Permissions

```
Owner         → Full access to everything
Admin         → Full access except organization-level settings
Doctor        → Patients (read), Clinical (full), Treatment Plans (full),
                Billing (read), own schedule
Assistant     → Patients (read), Clinical (read/assist), limited write
Receptionist  → Patients (CRUD), Appointments (CRUD), Clinical (none),
                Billing (read/create invoices)
Accountant    → Billing (full), Reports (financial), Patients (read)
```

### Business Rules

1. Every organization has default system roles created on setup (Owner, Admin, Doctor, Assistant, Receptionist, Accountant).
2. System roles (`is_system = true`) cannot be deleted but their permissions can be customized.
3. A user must have at least one role.
4. A user belongs to one primary branch but can be granted access to other branches (future).
5. Provider-specific fields (`specialty`, `license_number`, `ProviderSchedule`) only apply when `is_provider = true`.
6. Provider schedules must fall within the branch's working hours.
7. Passwords must meet minimum complexity requirements (min 8 chars, mixed case, number).
8. Failed login attempts are tracked; account locks after 5 consecutive failures for 15 minutes.
9. *(v1.6)* Each user has interface preferences that only they can read and change (`/users/me/preferences`, no
   role grant needed beyond being signed in; nobody reads or edits another user's). Only known keys are stored, each
   with its allowed values: `last_booking_source` (an appointment source), `tooth_label_mode` (universal / fdi /
   palmer) and `chart_work_view` (existing / planned / both) and, *v1.8*, `time_format` (`12h` / `24h`; the interface shows every
   time of day as 12-hour with AM/PM unless the user chose `24h` — display and time inputs only, storage and the API
   stay `HH:mm` 24-hour) and, *v1.9*, `chart_style` (`basic` / `advanced`; the dental chart style of §10 — display
   only, default `basic`). A missing value means the screen's normal default.
   Preferences are returned with the login payload, and changes are audited like any write. They are conveniences:
   no business rule depends on them.
10. *v1.7*: a successful password reset (valid, unused link) of an **active** account signs the user in — the
    response is the login payload (new access + refresh token pair) — after revoking every other refresh token of
    the account and clearing its failed-login counter and lock. For an inactive account the password is changed but
    no session is issued. The reset is audited as an `update` of the user (no password value in `changes`) and the
    session it opens as a `login`.
11. *v1.7*: a custom role may be created as a copy of another role of the same organisation (`copy_from_role_id`):
    it starts with exactly that role's permissions, each with its scope, in the same transaction; afterwards it is an
    ordinary custom role (rule 2 does not apply to it).

### Authentication Flow

```
Login Request (email + password)
        ↓
Validate credentials
        ↓
Generate JWT Access Token (15 min) + Refresh Token (7 days)
        ↓
Store refresh token in Redis
        ↓
Return tokens to client
```

### API Endpoints

```
POST   /api/v1/auth/login                         # Login
POST   /api/v1/auth/refresh                        # Refresh token
POST   /api/v1/auth/logout                         # Logout (invalidate token)
POST   /api/v1/auth/forgot-password                # Send reset email
POST   /api/v1/auth/reset-password                 # Reset password (v1.7: returns a session for an active account — rule 10)

GET    /api/v1/users                               # List users
POST   /api/v1/users                               # Create user
GET    /api/v1/users/:id                            # Get user
PUT    /api/v1/users/:id                            # Update user
DELETE /api/v1/users/:id                            # Deactivate user
PUT    /api/v1/users/:id/roles                      # Assign roles
GET    /api/v1/users/me/preferences                 # v1.6 — the signed-in user's own preferences
PATCH  /api/v1/users/me/preferences                 # v1.6 — change some of them (known keys only)

GET    /api/v1/roles                               # List roles
POST   /api/v1/roles                               # Create custom role (v1.7: optional copy_from_role_id — rule 11)
PUT    /api/v1/roles/:id                            # Update role
PUT    /api/v1/roles/:id/permissions                # Assign permissions
GET    /api/v1/permissions                          # List all permissions

GET    /api/v1/providers                            # List providers
GET    /api/v1/providers/:id/schedule               # Get provider schedule
PUT    /api/v1/providers/:id/schedule               # Set provider schedule
```

---

## 7. Module 3 — Patient Management

### Entities

#### Patient

| Field                  | Type      | Constraints          | Description                        |
| ---------------------- | --------- | -------------------- | ---------------------------------- |
| id                     | UUID      | PK                   |                                    |
| branch_id              | UUID      | FK → Branch          | Registered at branch               |
| patient_number         | String    | Unique, auto-gen     | Human-readable ID (e.g., "P-00001")|
| first_name             | String    | Required             |                                    |
| middle_name            | String    | Optional             | Second name (v1.13)                |
| last_name              | String    | Required             |                                    |
| first_name_ar          | String    | Optional             |                                    |
| middle_name_ar         | String    | Optional             | (v1.13)                            |
| last_name_ar           | String    | Optional             |                                    |
| date_of_birth          | Date      | Required on create   | Cannot be blanked later (v1.13)    |
| gender                 | Enum      | male/female/other    | Required on create; cannot be blanked later (v1.14) |
| national_id            | String    | Optional             | National/Iqama ID                  |
| phone                  | String    | Required             | Primary phone                      |
| phone_secondary        | String    | Optional             |                                    |
| whatsapp_number        | String    | Optional             |                                    |
| email                  | String    | Optional             |                                    |
| address                | Text      | Optional             |                                    |
| city                   | String    | Optional             |                                    |
| country                | String    | Optional             |                                    |
| blood_type             | Enum      | A+/A-/B+/B-/AB+/AB-/O+/O- | Optional                  |
| emergency_contact_name | String    | Optional             |                                    |
| emergency_contact_phone| String    | Optional             |                                    |
| emergency_contact_relation | String | Optional           |                                    |
| preferred_language     | String    | Default: "ar"        |                                    |
| occupation             | String    | Optional             |                                    |
| referral_source        | Enum      | walk_in/social_media/referral/insurance/advertising/other | How they found the clinic |
| referred_by_patient_id | UUID      | FK → Patient (self)  | If referred by another patient     |
| medical_notes          | Text      | Optional             | General medical notes              |
| allergies              | Text[]    | Optional             | List of allergies                  |
| chronic_conditions     | Text[]    | Optional             | List of chronic conditions         |
| current_medications    | Text[]    | Optional             | List of current medications        |
| tags                   | String[]  | Optional             | Patient tags for segmentation      |
| status                 | Enum      | active/inactive/deceased | Patient status                 |
| registration_date      | Date      | Auto (today)         |                                    |
| last_visit_date        | Date      | Optional             | Updated on each visit              |
| created_at             | Timestamp | Auto                 |                                    |
| updated_at             | Timestamp | Auto                 |                                    |
| created_by             | UUID      | FK → User            | Who registered this patient        |

### Unified Patient Timeline

The Patient Profile page aggregates data from multiple modules into a single chronological view:

```
Patient Profile
├── Summary Card (demographics, alerts, balance)
├── Timeline (chronological)
│   ├── Appointments
│   ├── Visits / Encounters
│   ├── Diagnoses
│   ├── Treatment Plans
│   ├── Procedures Performed
│   ├── Prescriptions
│   ├── Documents Uploaded
│   ├── Payments Made
│   ├── Communications Sent
│   └── Audit Trail
├── Dental Chart (if dental patient)
├── Treatment Plans (active)
├── Financial Summary
│   ├── Total Billed
│   ├── Total Paid
│   └── Outstanding Balance
└── Quick Actions
    ├── Book Appointment
    ├── Create Encounter
    ├── Send Message
    └── Create Invoice
```

### Business Rules

1. `patient_number` is auto-generated per organization with configurable prefix (default: "P-").
2. Phone number is required and should be validated (format).
3. Duplicate detection on (phone + first_name + last_name) — warn, don't block. *v1.5*: phone numbers are compared — for duplicate detection and for search — in one canonical international form (E.164); a number typed without a country code takes the dialling code of the branch's `country` (SA → +966), a number typed with one keeps it. The number as typed is what is stored and shown.
4. Deleting a patient is always a soft-delete (status → inactive). Patients with encounters can never be hard-deleted.
5. `last_visit_date` is automatically updated when an encounter is completed.
6. Tags are free-form strings useful for segmentation (e.g., "VIP", "needs-followup", "orthodontics").
7. Allergies and chronic conditions should display as prominent alerts on the patient profile.

### API Endpoints

```
GET    /api/v1/patients                            # List patients (search, filter, paginate)
POST   /api/v1/patients                            # Register new patient
GET    /api/v1/patients/:id                         # Get full patient profile
PUT    /api/v1/patients/:id                         # Update patient info
DELETE /api/v1/patients/:id                         # Soft-delete patient

GET    /api/v1/patients/:id/timeline                # Get unified timeline
GET    /api/v1/patients/:id/appointments             # Patient's appointments
GET    /api/v1/patients/:id/encounters               # Patient's encounters
GET    /api/v1/patients/:id/treatment-plans          # Patient's treatment plans
GET    /api/v1/patients/:id/invoices                 # Patient's invoices
GET    /api/v1/patients/:id/documents                # Patient's documents
GET    /api/v1/patients/:id/messages                 # Patient's communication history
GET    /api/v1/patients/:id/balance                  # Financial summary

POST   /api/v1/patients/search                      # Advanced search
GET    /api/v1/patients/duplicates                   # Check for duplicates
```

### Redis Caching Strategy

- Cache recently accessed patient profiles (TTL: 5 min).
- Cache patient search results for common queries (TTL: 2 min).
- Invalidate cache on any patient update.

---

## 8. Module 4 — Appointment Management

### Entities

#### Appointment

| Field              | Type      | Constraints          | Description                         |
| ------------------ | --------- | -------------------- | ----------------------------------- |
| id                 | UUID      | PK                   |                                     |
| branch_id          | UUID      | FK → Branch          |                                     |
| patient_id         | UUID      | FK → Patient         |                                     |
| provider_id        | UUID      | FK → User (provider) | Assigned doctor                     |
| room_id            | UUID      | FK → Room (optional) | Assigned room/chair                 |
| service_id         | UUID      | FK → Service (opt.)  | Primary service for this visit      |
| appointment_number | String    | Unique, auto-gen     | Human-readable (e.g., "APT-00001") |
| date               | Date      | Required             | Appointment date                    |
| start_time         | Time      | Required             | Start time                          |
| end_time           | Time      | Required             | End time                            |
| duration           | Integer   | Computed             | Duration in minutes                 |
| type               | Enum      | new/follow_up/emergency/consultation | Appointment type  |
| status             | Enum      | See state machine    | Current status                      |
| priority           | Enum      | normal/urgent        | Priority level                      |
| chief_complaint    | Text      | Optional             | Reason for visit (brief)            |
| notes              | Text      | Optional             | Internal notes                      |
| check_in_time      | Timestamp | Optional             | When patient checked in             |
| check_out_time     | Timestamp | Optional             | When patient left                   |
| cancellation_reason| Text      | Optional             | If cancelled, why                   |
| cancelled_by       | UUID      | FK → User (opt.)     | Who cancelled                       |
| no_show_marked_by  | UUID      | FK → User (opt.)     | Who marked no-show                  |
| source             | Enum      | walk_in/phone/online/referral | How was it booked        |
| created_by         | UUID      | FK → User            |                                     |
| created_at         | Timestamp | Auto                 |                                     |
| updated_at         | Timestamp | Auto                 |                                     |

#### Waitlist (Basic)

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          |                                    |
| patient_id         | UUID      | FK → Patient         |                                    |
| provider_id        | UUID      | FK → User (optional) | Preferred provider                 |
| preferred_date     | Date      | Optional             |                                    |
| preferred_time     | Enum      | morning/afternoon/evening/any |                           |
| service_id         | UUID      | FK → Service (opt.)  |                                    |
| notes              | Text      | Optional             |                                    |
| status             | Enum      | waiting/contacted/booked/expired |                       |
| priority           | Integer   | Default: 0           | Queue priority                     |
| appointment_id     | UUID      | FK → Appointment (opt.) | *v1.7* — the appointment booked from this entry (rule 13) |
| created_at         | Timestamp | Auto                 |                                    |

### Appointment Status State Machine

```
                              ┌─────────────┐
                     ┌───────►│  Cancelled  │
                     │        └─────────────┘
                     │
┌───────────┐   ┌────┴──────┐   ┌─────────────┐   ┌─────────────┐
│ Scheduled ├──►│ Confirmed ├──►│  Checked-in ├──►│ In-progress │
└─────┬─────┘   └────┬──────┘   └──────┬──────┘   └──────┬──────┘
      │              │                 │                  │
      │              │                 │           ┌──────▼──────┐
      │              │                 │           │  Completed  │
      │              │                 │           └─────────────┘
      │              │                 │
      ▼              ▼                 ▼
┌─────────────┐ ┌───────────┐  ┌─────────────┐
│  Cancelled  │ │ Cancelled │  │   No-show   │
└─────────────┘ └───────────┘  └─────────────┘
```

> *v1.5 (feature 013)*: a patient who arrives for a **Scheduled** (unconfirmed) appointment is checked in directly —
> Scheduled → Checked-in, with the same side effects and date rules as Confirmed → Checked-in. Walk-ups and
> unconfirmed bookings are the common case at the front desk.

**Valid Transitions:**

| From        | To                                        |
| ----------- | ----------------------------------------- |
| Scheduled   | Confirmed, Checked-in (*v1.5*), Cancelled, No-show |
| Confirmed   | Checked-in, Cancelled, No-show            |
| Checked-in  | In-progress, No-show (rare)               |
| In-progress | Completed                                 |
| Completed   | — (terminal state)                        |
| Cancelled   | Scheduled (re-book)                       |
| No-show     | Scheduled (re-book)                       |

### Business Rules

1. Appointments cannot be booked:
   - Outside branch working hours.
   - On holidays.
   - Outside provider's schedule.
   - When the provider already has an appointment at that time.
   - When the room is already occupied at that time (if room assigned).
2. Default appointment duration comes from the Service's `duration` field, or provider's `slot_duration`.
3. Double-booking the same provider is blocked by default (can be overridden by Admin).
4. When an appointment is moved to "Checked-in", `check_in_time` is auto-set.
5. When status becomes "Completed", `check_out_time` is auto-set.
6. Cancellation requires a `cancellation_reason`.
7. No-show appointments should trigger a log entry and optionally increment a patient's no-show counter.
8. Rescheduling = cancel old + create new (linked via `rescheduled_from` reference).
9. Waitlist entries are auto-expired after their `preferred_date` passes.
10. *v1.7* — **next available**: the first free slot of a provider for a duration (resolved as for slots — rule 2),
    searched day by day from a start date (never before today; today only from the current time) up to **60 days**
    ahead, with the same rules as slots (branch hours and breaks, holidays, provider schedule, existing bookings).
    None within the horizon is an empty answer, not an error.
11. *v1.7* — **reschedule** (rule 8) is one transaction: the new appointment is created and the old one cancelled
    together, or neither. The appointment being moved never conflicts with itself (it is excluded from the provider
    and room conflict checks of the new time). `rescheduled_from` is set only by the reschedule action; a booking
    request cannot set it. The new appointment may change date, time, provider and room; everything else is copied.
12. *v1.7* — **calendar availability**: the calendar data carries, for every day shown, the holiday (if any), the
    branch's open time (working hours minus breaks) and each shown provider's available time (branch open time
    intersected with the provider's schedule; the branch open time when the provider has no schedule). The day view
    grouped by provider shows every active provider available that day (plus any provider with appointments that
    day); grouped by room, every active room. Clients shade what is not available and past.
13. *v1.7* — **booking from a waitlist entry**: a booking may name a `waitlist_id`. The entry must belong to the same
    branch and patient and be `waiting` or `contacted`, and the caller must also be allowed to update it (as for
    `PUT /waitlist/:id`). The appointment is created and the entry set to `booked` with `appointment_id` in the same
    transaction; any refusal leaves both unchanged. The entry change is audited on its own.

### Calendar Views

- **Daily View**: All appointments for a specific date, grouped by provider or room.
- **Weekly View**: 7-day view per provider.
- **Provider View**: One provider's full schedule.
- **Room View**: One room's booking schedule.
- *v1.7*: unavailable time (rule 12) is shaded and cannot be booked by clicking; a scheduled or confirmed
  appointment can be **dragged** to an available cell (another time, provider, room or — in the weekly view — day)
  and, after a confirmation, is rescheduled (rule 11) — by users allowed to update it (a doctor limited to their own
  appointments within their own column). The booking dialog offers *Next available* (rule 10) and, to users who may
  create patients, registration of a new patient in place (§7 rules apply unchanged).

### API Endpoints

```
GET    /api/v1/appointments                        # List (filterable by date, provider, status)
POST   /api/v1/appointments                        # Book appointment (v1.7: optional waitlist_id — rule 13)
GET    /api/v1/appointments/:id                     # Get appointment details
PUT    /api/v1/appointments/:id                     # Update appointment
DELETE /api/v1/appointments/:id                     # Cancel appointment

POST   /api/v1/appointments/:id/check-in            # Check in patient
POST   /api/v1/appointments/:id/start               # Start encounter
POST   /api/v1/appointments/:id/complete             # Complete appointment
POST   /api/v1/appointments/:id/no-show              # Mark as no-show
POST   /api/v1/appointments/:id/reschedule           # Reschedule

GET    /api/v1/appointments/calendar                 # Calendar view data (v1.7: + availability — rule 12)
GET    /api/v1/appointments/slots                    # Available slots for a provider+date
GET    /api/v1/appointments/next-available           # v1.7 — first free slot of a provider from a date (rule 10)

POST   /api/v1/waitlist                             # Add to waitlist
GET    /api/v1/waitlist                              # List waitlist
PUT    /api/v1/waitlist/:id                          # Update waitlist entry
DELETE /api/v1/waitlist/:id                          # Remove from waitlist
```

### Redis Caching Strategy

- Cache today's appointment list per branch (TTL: 1 min, invalidate on change).
- Cache provider available slots (TTL: 1 min).
- Cache appointment counts for dashboard (TTL: 5 min).

---

## 9. Module 5 — Visit / Encounter Management

### Entities

#### Encounter

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          |                                    |
| appointment_id     | UUID      | FK → Appointment (opt.) | Linked appointment              |
| patient_id         | UUID      | FK → Patient         |                                    |
| provider_id        | UUID      | FK → User (provider) |                                    |
| encounter_number   | String    | Unique, auto-gen     | e.g., "ENC-00001"                  |
| encounter_date     | Date      | Required             |                                    |
| start_time         | Timestamp | Auto                 |                                    |
| end_time           | Timestamp | Optional             |                                    |
| chief_complaint    | Text      | Optional             | Primary reason for visit           |
| clinical_notes     | Text      | Optional             | Free-text clinical notes           |
| examination_notes  | Text      | Optional             | Physical examination findings      |
| follow_up_needed   | Boolean   | Default: false       |                                    |
| follow_up_date     | Date      | Optional             | Suggested follow-up date           |
| follow_up_notes    | Text      | Optional             |                                    |
| status             | Enum      | in_progress/completed/cancelled |                         |
| created_at         | Timestamp | Auto                 |                                    |
| updated_at         | Timestamp | Auto                 |                                    |

#### Diagnosis

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| encounter_id       | UUID      | FK → Encounter       |                                    |
| patient_id         | UUID      | FK → Patient         | Denormalized for easier querying   |
| kind               | Enum      | diagnosis/symptom/sign/chronic_condition, default diagnosis | *v1.10* — the finding's kind |
| catalog_item_id    | UUID      | FK → ClinicalCatalogItem (opt.) | *v1.10* — the catalogue entry it was picked from |
| code               | String    | Optional, max 32     | ICD-10-CM or clinic code (snapshot from the catalogue, or typed) |
| name               | String    | Required             | Finding name (English snapshot, or typed) |
| name_ar            | String    | Optional             | *v1.10* — Arabic name snapshot     |
| description        | Text      | Optional             | Additional details                 |
| type               | Enum      | primary/secondary    | Primary or secondary — diagnoses only (*v1.10*) |
| certainty          | Enum      | suspected/provisional/confirmed | *v1.10* — diagnoses only; default confirmed |
| severity           | Enum      | mild/moderate/severe | Optional severity                  |
| tooth_numbers      | Integer[] | Default []           | *v1.10* — teeth concerned (§10 stored numbers) |
| notes              | Text      | Optional             |                                    |
| created_at         | Timestamp | Auto                 |                                    |

#### ClinicalCatalogItem (*v1.10*)

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| organization_id    | UUID      | FK → Organization    | One catalogue per organisation     |
| seed_key           | String    | Optional, max 64; unique per organisation | Set on seeded entries (ICD code or `local:<slug>`); keeps seeding idempotent |
| kind               | Enum      | diagnosis/symptom/sign/chronic_condition | What the entry records |
| code_system        | Enum      | icd10_cm/local       | ICD-10-CM (seeded) or clinic-local |
| code               | String    | Optional, max 32; unique per (organisation, code_system) | e.g. K02.52 |
| name               | String    | Required, max 255    | English name                       |
| name_ar            | String    | Required, max 255    | Arabic name                        |
| synonyms           | String[]  | Default []           | Other words that find the entry    |
| search_text        | Text      | Derived              | Lower-cased, Arabic-letter-folded code, names and synonyms |
| dental_condition   | Enum      | ToothConditionType (opt.) | Chart mapping for *Add to chart* (§10 rule 13) |
| tooth_status       | Enum      | ToothStatus (opt.)   | Chart mapping (only one of the two may be set) |
| is_system          | Boolean   | Default false        | Seeded entry — code, English name, kind and code system are fixed |
| is_active          | Boolean   | Default true         | Deactivated entries are hidden from search; never deleted |
| created_at / updated_at | Timestamp | Auto          |                                    |

#### Procedure

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| encounter_id       | UUID      | FK → Encounter       |                                    |
| patient_id         | UUID      | FK → Patient         | Denormalized                       |
| service_id         | UUID      | FK → Service         | Which service was performed        |
| provider_id        | UUID      | FK → User            | Who performed it                   |
| treatment_plan_id  | UUID      | FK → TreatmentPlan (opt.) | If part of a treatment plan   |
| planned_procedure_id | UUID   | FK → PlannedProcedure (opt.) | Links to planned procedure |
| name               | String    | Required             | Procedure name                     |
| description        | Text      | Optional             | Additional details                 |
| tooth_number       | Integer   | Optional             | For dental procedures              |
| tooth_surface      | String[]  | Optional             | For dental (e.g., ["M","O","D"])   |
| quantity           | Integer   | Default: 1           |                                    |
| unit_price         | Decimal   | Required             | Price at time of procedure         |
| discount           | Decimal   | Default: 0           | Discount amount                    |
| total_price        | Decimal   | Computed             | (unit_price * quantity) - discount  |
| status             | Enum      | completed/cancelled  |                                    |
| notes              | Text      | Optional             |                                    |
| performed_at       | Timestamp | Auto                 |                                    |
| created_at         | Timestamp | Auto                 |                                    |

#### VisitIntake (*v1.15*)

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          |                                    |
| patient_id         | UUID      | FK → Patient         |                                    |
| appointment_id     | UUID      | FK → Appointment (opt.), unique | The appointment that carries the intake |
| encounter_id       | UUID      | FK → Encounter (opt.), unique | Set when the intake is saved from the encounter |
| systolic           | Integer   | Optional, 50–260     | mmHg                               |
| diastolic          | Integer   | Optional, 30–160, lower than systolic | mmHg              |
| pulse              | Integer   | Optional, 20–250     | Beats per minute                   |
| respiratory_rate   | Integer   | Optional, 4–80       | Breaths per minute                 |
| temperature        | Decimal   | Optional, 30.0–45.0  | °C, one decimal                    |
| oxygen_saturation  | Integer   | Optional, 50–100     | %                                  |
| blood_glucose      | Integer   | Optional, 20–800     | mg/dL                              |
| glucose_timing     | Enum      | fasting/random       | Only with `blood_glucose`; random when not chosen |
| weight             | Decimal   | Optional, 0.5–500    | kg, two decimals                   |
| height             | Decimal   | Optional, 20–260     | cm, one decimal                    |
| notes              | Text      | Optional, max 1000   |                                    |
| recorded_by        | UUID      | FK → User            | Who first recorded it              |
| updated_by         | UUID      | FK → User (opt.)     | Who last changed it                |
| created_at / updated_at | Timestamp | Auto            |                                    |

At least one of `appointment_id` and `encounter_id` is set. The body-mass index (weight in kg ÷ height in m²,
one decimal) is computed for display and never stored.

### Encounter Flow

```
Appointment (Checked-in)
        ↓
Create Encounter (status: in_progress)
        ↓
Record Chief Complaint
        ↓
Add Clinical / Examination Notes
        ↓
Record Diagnoses
        ↓
Perform Procedures (updates Dental Chart if dental)
        ↓
Update Treatment Plan (if applicable)
        ↓
Attach Documents (X-rays, photos)
        ↓
Set Follow-up (if needed)
        ↓
Complete Encounter (status: completed)
        ↓
Appointment → Completed
```

> *v1.11*: the encounter page shows this flow as steps (rule 16). The steps are guidance, not a wizard; the order
> above is the suggested order, and any step may be done at any time.

### Business Rules

1. An encounter can exist without an appointment (walk-in scenario).
2. When an encounter is created from an appointment, the appointment status must be "Checked-in" or "In-progress".
3. Creating an encounter auto-transitions the appointment to "In-progress".
4. Completing an encounter auto-transitions the appointment to "Completed".
5. Diagnoses and procedures belong to an encounter, but also have a `patient_id` for timeline queries.
6. Procedure `unit_price` is captured at the time of the procedure (snapshot), not a live reference to the service price.
7. Procedures linked to a Treatment Plan should update the `PlannedProcedure` status to "completed".
8. Only providers (users with `is_provider = true`) can create/complete encounters.
9. A completed encounter cannot be edited unless by an Admin (with audit trail).
10. *v1.5*: notes are saved explicitly, never on a timer. Text typed into an in-progress encounter's notes and not yet saved is kept through other saves on the encounter (diagnoses, procedures, follow-up), is saved together with *Complete visit*, and before leaving the encounter for *Book follow-up*; leaving the encounter page with unsaved notes asks for confirmation.
11. *v1.10* — **Findings**: a diagnosis row records one visit **finding** of a kind — diagnosis, symptom, sign or
    chronic condition. Only diagnoses have a role (primary/secondary) and a certainty (suspected, provisional or
    confirmed; confirmed by default). Every row recorded before v1.10 is a diagnosis.
12. *v1.10*: a finding picked from the catalogue keeps a link and a snapshot of its code, English and Arabic names;
    later catalogue edits or deactivation never change recorded findings. Free-text findings (no link) remain allowed.
13. *v1.10*: saving a **chronic-condition** finding adds "English name / Arabic name" (or the one name there is) to
    the patient's `chronic_conditions` in the same transaction, unless an entry equal (case-insensitive, trimmed) to
    the English name, the Arabic name or that combined form is already there. The patient change is audited as a
    patient update with before/after lists and clears the patient caches. It needs no Patients grant. Removing or
    editing the finding never changes the patient's list.
14. *v1.10*: diagnosis and chronic-condition findings are written with Encounters **Update** (as before). Symptom and
    sign findings may also be written with Encounters **Record findings** (§20).
    - Holders whose Encounters Read is own-records-only (the Assistant) may, through this grant, list and open the
      **in-progress** encounters of their branch.
    - On those encounters they may add, change and remove symptoms and signs only; every other part stays read-only.
    - Completed and cancelled encounters stay outside their reach.
15. *v1.10* — **Catalogue**: every organisation has one catalogue, seeded with ICD-10-CM K00–K14 billable codes plus
    common dental symptoms, signs and chronic conditions, all in English and Arabic. The seed is idempotent and runs
    at organisation creation and once for existing organisations.
    - **Search**: it matches a code prefix, any word of either name, or a synonym, case-insensitively. Arabic letter
      forms (أ إ آ → ا, ة → ه, ى → ي) and diacritics are folded. Only active entries are returned, code and
      name-start matches first, at most 20.
    - **Empty query**: it returns the organisation's 10 most used active entries of the kind over the last 90 days.
    - **Clinic entries**: administrators add them, edit all their fields, and may edit the Arabic name, synonyms and
      chart mapping of seeded entries.
    - **No deletion**: entries are deactivated and reactivated, never deleted.
16. *v1.11* — **Guided encounter**: the encounter page presents the flow as steps — *Complaint*, *Findings*,
    *Chart*, *Procedures*, *Plan*, *Summary* — in a sticky step bar. A click scrolls to the step, and the step on
    screen is marked current.
    - **Completion marks**:

      | Step | Marked when |
      |---|---|
      | Complaint | Saved complaint or notes |
      | Findings | At least one finding |
      | Chart | A condition linked to the encounter, a tooth procedure, or *Mark chart reviewed* in the page session (not stored) |
      | Procedures | At least one non-cancelled procedure |
      | Plan | A plan created from, or a planned item recorded in, the encounter |
      | Summary | Completed |

    - Steps never block *Complete visit*. Only the empty-encounter rule applies.
    - **Chart**: the dental chart is shown inline (always open) with its full behaviour. On an open encounter,
      *Treat* and planning work without leaving the page, and the chart refreshes in place after saves that change
      it.
    - **Summary**: it recaps the encounter and holds the follow-up. Its soft warnings — no complaint, no diagnosis,
      no procedure, unsaved notes, follow-up not booked — never block.
17. *v1.15* — **Visit intake**: an intake holds the vital signs and body measures taken before the provider sees
    the patient. Every value is optional; an intake needs at least one value or a note.
    - **One per appointment and one per encounter.** Saving again replaces the values (no second row); the change
      is audited with the values before and after.
    - **The appointment carries it.** An encounter started from an appointment shows that appointment's intake with
      no re-typing. An intake saved from an encounter that has an appointment is the same record. An encounter
      without an appointment has its own.
    - **Ranges** (table above) catch typing mistakes; they are not clinical limits. A value out of range refuses
      the whole save, naming the field and its range. No reference ranges or alerts are applied, for adults or
      children.
    - **Units** are fixed: mmHg, beats and breaths per minute, °C, %, mg/dL, kg, cm.
    - It never blocks an encounter, changes no step mark and raises no summary warning. It adds no timeline entry.
18. *v1.15* — **Who records and reads an intake, and when**:
    - **On an appointment** — recording needs Appointments Read and Encounters *Record intake* (§20). It is allowed
      for a scheduled, confirmed or checked-in appointment dated today (the branch's day), and while the
      appointment is in progress. It is refused for a cancelled, no-show or completed appointment, and for an
      inactive or deceased patient.
    - **In an encounter** — recording needs Encounters Read and Encounters *Record intake*, on an in-progress
      encounter. Holders whose Encounters Read is own-records-only but whose *Record intake* is unrestricted (the
      Assistant) reach the in-progress encounters of their branch, as in rule 14.
    - **Reading** on an appointment needs Appointments Read together with either Encounters *Record intake* or
      Encounters Read; any other appointment reader gets the appointment without the intake. Reading in an
      encounter needs Encounters Read.
    - A holder without Encounters Read (the Receptionist) reaches the intake only through the appointment and gains
      no access to any other part of an encounter. An intake response carries intake fields only.
    - A completed or cancelled encounter's intake is read-only for everyone.
19. *v1.15* — **Follow-up list**: a read-only list of completed encounters whose follow-up was requested
    (`follow_up_needed`), for turning the request into a booking without opening the encounter.
    - **Row**: patient (name, number, phone), provider, follow-up date, follow-up note, and the booking state.
      No diagnosis, note, procedure, chart or plan content.
    - **Booked** means the patient has a scheduled or confirmed appointment with that provider dated today or
      later; the row shows that appointment's date.
    - **Left out**: inactive and deceased patients; rows already followed by a later completed encounter of the
      same patient with the same provider; and, unless *Older* is asked for, rows more than 12 months past their
      follow-up date (or, without a date, past their encounter). No row is ever deleted.
    - **Order**: by follow-up date, rows without a date last; a date before today is marked overdue.
    - **Filters**: provider, *Not booked*, *Older*.
    - **Access**: Follow-ups *Read* (§20). An own-records-only holder (the Doctor) sees their own patients' rows.
      The grant gives no access to encounters.

### API Endpoints

```
POST   /api/v1/encounters                          # Create encounter
GET    /api/v1/encounters                           # List encounters
GET    /api/v1/encounters/:id                        # Get encounter details
PUT    /api/v1/encounters/:id                        # Update encounter
POST   /api/v1/encounters/:id/complete               # Complete encounter

POST   /api/v1/encounters/:id/diagnoses              # Add diagnosis / finding (v1.10: kind, certainty, catalog_item_id, tooth_numbers)
GET    /api/v1/encounters/:id/diagnoses               # List diagnoses / findings
PUT    /api/v1/diagnoses/:id                          # Update diagnosis / finding
DELETE /api/v1/diagnoses/:id                          # Remove diagnosis / finding

GET    /api/v1/clinical-catalog                       # Search (q, kind, include_inactive) or most used (no q)  (v1.10)
POST   /api/v1/clinical-catalog                       # Add a clinic entry                                     (v1.10)
PUT    /api/v1/clinical-catalog/:id                   # Edit an entry (seeded: Arabic name, synonyms, mapping)  (v1.10)
POST   /api/v1/clinical-catalog/:id/deactivate        # Hide from search                                       (v1.10)
POST   /api/v1/clinical-catalog/:id/activate          # Show again                                              (v1.10)

POST   /api/v1/encounters/:id/procedures              # Add procedure
GET    /api/v1/encounters/:id/procedures               # List procedures
PUT    /api/v1/procedures/:id                          # Update procedure

GET    /api/v1/appointments/:id/intake                # The appointment's intake, or none            (v1.15)
PUT    /api/v1/appointments/:id/intake                # Record or replace it                          (v1.15)
GET    /api/v1/encounters/:id/intake                  # The encounter's intake, or none               (v1.15)
PUT    /api/v1/encounters/:id/intake                  # Record or replace it                          (v1.15)
GET    /api/v1/follow-ups                             # Follow-up list (provider_id, not_booked, older) (v1.15)
```

---

## 10. Module 6 — Dental Module (Specialty)

### Design Principle

> The Dental Module is a **plugin** on top of the Core Clinical Engine. The core system (Encounter, Diagnosis, Procedure) is specialty-agnostic. The Dental Module adds dental-specific data structures (Teeth, Surfaces, Odontogram) that augment the core entities.

### Entities

#### DentalChart

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| patient_id         | UUID      | FK → Patient, unique | One chart per patient              |
| chart_type         | Enum      | adult/child          | Permanent or deciduous             |
| notes              | Text      | Optional             | General dental notes               |
| last_updated_at    | Timestamp | Auto                 |                                    |
| created_at         | Timestamp | Auto                 |                                    |

#### ToothRecord

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| dental_chart_id    | UUID      | FK → DentalChart     |                                    |
| tooth_number       | Integer   | Required (1-32 adult, 51-85 child) | Universal tooth numbering |
| status             | Enum      | present/missing/implant/impacted/unerupted | Tooth status |
| notes              | Text      | Optional             |                                    |
| updated_at         | Timestamp | Auto                 |                                    |

#### ToothCondition

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| tooth_record_id    | UUID      | FK → ToothRecord     |                                    |
| encounter_id       | UUID      | FK → Encounter (opt.)| When this was diagnosed            |
| condition          | Enum      | caries/fracture/abscess/periodontitis/erosion/other + *v1.2*: pulpitis/pulp_necrosis/periapical_lesion/root_caries/attrition/abrasion/abfraction/calculus/discoloration/resorption/retained_root | Condition type |
| surfaces           | String[]  | Optional             | Affected surfaces (M,O,D,B,L,I)   |
| severity           | Enum      | mild/moderate/severe |                                    |
| description        | Text      | Optional             |                                    |
| diagnosed_at       | Timestamp | Auto                 |                                    |
| resolved_at        | Timestamp | Optional             | When condition was treated         |
| status             | Enum      | active/treated/monitoring |                              |

#### ToothProcedure

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| tooth_record_id    | UUID      | FK → ToothRecord     |                                    |
| procedure_id       | UUID      | FK → Procedure       | Links to core procedure            |
| kind               | Enum      | DentalProcedureKind, default `other` | What was done to the tooth — drives the odontogram drawing (*v1.2*) |
| surfaces           | String[]  | Optional             | Surfaces treated                   |
| material           | String    | Optional             | Material used (e.g., "composite")  |
| shade              | String    | Optional             | Shade code                         |
| notes              | Text      | Optional             |                                    |
| performed_at       | Timestamp | Auto                 |                                    |
| deleted_at         | Timestamp | Optional             | Set when the linked procedure's tooth number is cleared (soft delete; *v1.1*) |

> *v1.1 (feature 010)*: exactly one `ToothProcedure` per `procedure_id` (unique). Material, shade and
> notes are captured on the encounter procedure write as an optional `dental` object
> (`{ material, shade, notes, resolves_condition_ids }`) on `POST /encounters/:id/procedures` and
> `PUT /procedures/:id`; the listed conditions become `treated` (rule 5).
>
> *v1.2*: the `dental` object also carries `kind` (a `DentalProcedureKind`); when omitted it is taken
> from the procedure's service (`Service.dental_kind`, §12), else `other`.

### Dental-Specific Constants

#### Dental Procedure Kinds (*v1.2*)

```
filling, sealant, crown, veneer, inlay_onlay, root_canal, post_core,
extraction, implant, bridge_abutment, bridge_pontic, scaling, other
```

Existing work is drawn on the odontogram by kind (surface fill for filling / sealant / inlay_onlay,
crown ring for crown / implant crown / pontic, buccal arc for veneer, pulp mark for root_canal /
post_core, a connector between neighbouring teeth of the same arch that both carry a bridge kind).

#### Tooth Numbering (Universal / FDI)

```
Adult (Permanent):  1-32  (Universal) / 11-48 (FDI)
Child (Deciduous):  A-T  (Universal) / 51-85 (FDI)
```

MVP uses Universal numbering with optional FDI mapping.

> *v1.1 (feature 010) — storage of `ToothRecord.tooth_number` (Integer)*: permanent teeth are stored as
> Universal 1–32; deciduous teeth, whose Universal labels A–T cannot be stored in an integer column,
> are stored as their FDI numbers 51–55, 61–65, 71–75, 81–85 (the "51–85 child" range above) and
> displayed as A–T in Universal mode. No other values are valid.

> *v1.2 — Palmer display*: the odontogram may also label teeth in Palmer (Zsigmondy) notation —
> quadrant + position 1–8 for permanent teeth, A–E for deciduous teeth. Palmer, like FDI, is a
> display option only; storage is unchanged.

#### Tooth Surfaces

```
M  = Mesial
O  = Occlusal
D  = Distal
B  = Buccal (Facial)
L  = Lingual (Palatal)
I  = Incisal
```

#### Chart Styles (*v1.9*)

The odontogram of rule 7 can be drawn in two **styles**. Each user chooses one (`chart_style`, §6 rule 9), and
it applies to every chart that user opens (patient profile, visit, *Pick on chart*). The default is Basic. Both
styles are views of the **same data** and change nothing that is stored.

| Style | Drawing |
|---|---|
| **Basic** | The occlusal (top-down) arch, the v1.0–v1.8 drawing, unchanged |
| **Advanced** | One column per tooth: a buccal **side view** of the whole tooth (crown and roots) plus a **five-surface top view** (M, D, B, L and O, or I on front teeth) on the crown side, with the tooth label |

**Advanced layout**
- The upper arch is above the lower arch. Upper roots point up and lower roots point down.
- Within an arch the patient's right is on the viewer's left, around a midline marked *patient's right / patient's
  left*. The order never mirrors with the interface language.
- Each tooth has the schematic shape of its type: incisors, canines, premolars and molars, with a typical number of
  roots. Left and right teeth are mirror images.
- Deciduous teeth use deciduous shapes and sit in their own row, in the column of the permanent successor (for
  example 53 under 13). A child chart shows the deciduous rows only; a mixed chart shows both.

**Advanced drawing rules.** Colours and precedence are those of the Basic style: open conditions only, active
over monitoring. Planned work (§11 rule 11) is drawn with the same shapes, dashed in the planned colour.

| Data | Advanced drawing |
|---|---|
| Condition with surfaces | Those surfaces on the top view, and on the side view where visible |
| Whole-tooth condition | The whole crown |
| `pulpitis`, `pulp_necrosis` | The pulp coloured |
| `periapical_lesion`, `abscess` | A lesion at each root tip |
| `root_caries`, `calculus` | A band at the tooth's neck |
| `resorption` | The root tinted |
| `retained_root` | A root stump with a ghost crown |
| `filling`, `sealant`, `inlay_onlay` | The treated surfaces |
| `crown`, `bridge_abutment` | A cap over the crown |
| `veneer` | A facing on the buccal surface |
| `root_canal` | The canal filled inside the roots |
| `post_core` | The canal filled, with a post |
| `implant` kind or status `implant` | A fixture in place of the roots |
| `bridge_pontic` | A crown without a root |
| `extraction`, `scaling`, `other` | The Basic style's generic marker |
| Bridge connector | Between neighbouring same-arch teeth with bridge kinds, as in the Basic style |
| Status `missing` | A faint ghost with a cross |
| Status `impacted`, `unerupted` | A dashed outline below the gum line |
| X-ray/photo marker (§16 rule 14) | As in the Basic style |

### Business Rules

1. A `DentalChart` is auto-created when a patient's first dental encounter occurs.
2. `chart_type` defaults to "adult" for patients aged >= 12.
3. Each tooth (1-32 for adult) gets a `ToothRecord` created automatically with default status "present".
4. When a dental procedure is performed (via Encounter -> Procedure), a `ToothProcedure` record is created linking it to the relevant tooth.
5. Conditions can be marked as "treated" when a corresponding procedure is completed.
6. The Dental Chart is a **living document** — it accumulates all historical conditions and treatments.
7. The Odontogram UI renders the visual tooth chart using the `ToothRecord`, `ToothCondition`, and `ToothProcedure` data — *v1.2*: existing work is drawn by `ToothProcedure.kind` (cancelled procedures are not drawn), and open `PlannedProcedure`s are drawn as *planned* (§11 rule 11).
8. *v1.2*: when a **completed** procedure of kind `extraction` is recorded on a tooth, the tooth's status becomes `missing`; of kind `implant`, it becomes `implant`. The status change is audited. Cancelling the procedure later does not revert the status (the dentist corrects it by hand), mirroring rule 5.
9. *v1.2*: one condition can be added to several teeth of the same chart in a single request (bulk add, whole-tooth — no surfaces); each created condition is audited individually and the request is all-or-nothing. *v1.7*: likewise one **status** can be set on several teeth of the same chart in a single all-or-nothing request (the patient must be active, as for one tooth); teeth already at that status are left unchanged, and each changed tooth is audited individually.
10. *v1.7*: during an encounter in progress, a condition that is active or monitored can be **treated** from the chart: the procedure form opens pre-filled with its tooth and surfaces, a suggested `DentalProcedureKind` (caries/root caries → filling, pulpitis/pulp necrosis/periapical lesion → root_canal, calculus → scaling, retained root → extraction, otherwise none) and the condition among those the procedure resolves (rule 5). Nothing is saved until the procedure is saved.
11. *v1.9*: the chart styles (*Chart Styles* above) are display-only views of the same data. Every chart action
    (select, add or edit a condition, bulk condition or status, *Treat*, *Plan*) behaves the same and saves the
    same data in both styles. On the Advanced style, clicking a surface of the top view selects the tooth and
    pre-fills that surface in the next *Add condition*.
12. *v1.9* — **Pick on chart**: tooth-number fields of the encounter procedure form, the planned-procedure form (one
    tooth) and the document upload/edit form (several teeth) offer choosing the teeth on a chart drawn in the
    user's style and notation.
    - One tooth: a click chooses it and returns to the form.
    - Several teeth: a click toggles a tooth, Shift adds a range, then the user confirms.
    - The picker returns the stored numbers of this section (Universal 1–32, FDI 51–85).
    - It shows the patient's teeth when the user may read the chart (`dental_chart:read`) and the chart exists;
      otherwise it shows a plain dentition, adult or child by rule 2, without reading or creating a chart.
13. *v1.10* — **Add to chart**: a finding with tooth numbers, on an in-progress encounter, whose catalogue entry maps
    to a condition type or a tooth status, can be recorded on the patient's chart by a user with Dental Chart Write.
    - A condition mapping adds one active, whole-tooth condition per tooth, linked to the encounter, with the
      finding's severity (moderate when none). It uses rule 9's bulk condition.
    - A status mapping sets the status with rule 9's bulk status.
    - When any of the teeth is not on the chart, nothing is recorded and the missing teeth are named.

### API Endpoints

```
GET    /api/v1/patients/:id/dental-chart             # Get dental chart
POST   /api/v1/patients/:id/dental-chart             # Initialize dental chart
PUT    /api/v1/dental-charts/:id                      # Update dental chart metadata

GET    /api/v1/dental-charts/:id/teeth                # Get all teeth records
PUT    /api/v1/teeth/:id                              # Update tooth status
POST   /api/v1/teeth/:id/conditions                   # Add tooth condition
POST   /api/v1/dental-charts/:id/conditions/bulk      # Add one condition to several teeth (v1.2)
POST   /api/v1/dental-charts/:id/teeth/status/bulk    # Set one status on several teeth (v1.7, rule 9)
PUT    /api/v1/tooth-conditions/:id                    # Update tooth condition

GET    /api/v1/teeth/:id/procedures                    # Get tooth procedure history
```

### Periodontal Charting (*v1.12*)

A periodontal exam records pocket depths and related findings for the **permanent** teeth of one patient on one
date. Exams are kept as a dated history and compared over time. They are independent of `ToothCondition`: no
condition is created from an exam.

#### PerioExam

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          |                                    |
| patient_id         | UUID      | FK → Patient         |                                    |
| encounter_id       | UUID      | FK → Encounter (opt.) | Visit it was recorded in (same patient, not cancelled) |
| examiner_id        | UUID      | FK → User            | The examining provider             |
| exam_date          | Date      | Required, default today |                                 |
| status             | Enum      | draft/completed      | See §18                            |
| notes              | Text      | Optional             |                                    |
| summary            | JSON      | Set on completion    | Snapshot of rule P6's figures      |
| completed_at / completed_by | Timestamp / UUID | Set on completion |                        |
| was_completed      | Boolean   | Default false        | True once ever completed (blocks deletion) |
| deleted_at         | Timestamp | Optional             | Soft delete (never-completed drafts only) |
| created_at / updated_at | Timestamp | Auto          |                                    |

#### PerioToothReading

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| perio_exam_id      | UUID      | FK → PerioExam       |                                    |
| tooth_number       | Integer   | 1–32 (Universal); unique per exam | Permanent teeth only    |
| skipped            | Boolean   | Default false        | Not examined (missing, not erupted…) |
| implant            | Boolean   | Default false        | Preset from the chart's `implant` status; no furcation |
| mobility           | SmallInt  | Optional, 0–3        |                                    |
| furcation_b / furcation_l / furcation_m / furcation_d | SmallInt | Optional, 0–3; only entrances of rule P3 | Furcation grade per entrance |
| notes              | Text      | Optional             |                                    |
| updated_at         | Timestamp | Auto                 |                                    |

#### PerioSite

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| tooth_reading_id   | UUID      | FK → PerioToothReading |                                  |
| site               | Enum      | mb/b/db/ml/l/dl; unique per tooth reading | Mesio-buccal … disto-lingual (lingual = palatal on upper teeth) |
| probing_depth      | SmallInt  | Optional, 0–15 mm    |                                    |
| gingival_margin    | SmallInt  | Optional, −5 to +10 mm | Positive = recession (margin apical to the CEJ) |
| bleeding           | Boolean   | Default false        | Bleeding on probing                |
| suppuration        | Boolean   | Default false        |                                    |

#### Rules

- **P1**: an exam covers the 32 permanent teeth. It starts with teeth that are `missing` on the patient's chart
  skipped, or with none skipped when there is no chart; no chart is created. Any tooth may be skipped or
  un-skipped. Implants are measured like teeth, with no furcation.
- **P2**: clinical attachment level = probing depth + gingival margin, computed per site where both exist. It is
  never stored.
- **P3**: furcation entrances are:

  | Tooth | Entrances |
  |---|---|
  | Upper molars | B, M, D (mesio- and disto-palatal) |
  | Lower molars | B, L |
  | Upper first premolars | M, D |

  Other teeth and entrances are refused.
- **P4**: a tooth and its six sites are saved together, in one audited write, when entry moves past the tooth. The
  last write wins per tooth.
- **P5**: entry follows the probing order: upper buccal from patient-right to patient-left, upper palatal back,
  lower lingual from patient-left to patient-right, lower buccal back. Skipped teeth are passed over.
- **P6** — **Summary** over measured sites:
  - bleeding on probing %;
  - mean probing depth and mean attachment level;
  - sites with probing depth ≥ 4 mm and ≥ 6 mm;
  - teeth with mobility ≥ 1;
  - teeth with any furcation ≥ 1;
  - teeth measured.
- **P7**: completing an exam fixes its summary, sets `completed_at`/`completed_by`/`was_completed` and makes it
  read-only. It then appears in the patient timeline (§7) for Perio Chart readers. Only drafts that were never
  completed can be deleted (soft).
- **P8**: Owner/Admin (Perio Chart *Reopen*) may reopen a completed exam to draft. The reopen is audited, with the
  previous summary in the audit entry, and completing again fixes a new summary.
- **P9**: two exams of the same patient can be compared per site. The probing-depth change is shown, and changes of
  ≥ 2 mm are flagged worse or better. Attachment-level changes are shown but not flagged.

#### API Endpoints

```
GET    /api/v1/patients/:id/perio-exams               # List a patient's exams (summary figures)
POST   /api/v1/patients/:id/perio-exams               # Start a draft (encounter_id?, exam_date?, examiner_id?)
GET    /api/v1/perio-exams/:id                        # Exam with teeth, sites, computed values
PUT    /api/v1/perio-exams/:id                        # Update draft header (date, examiner, notes, encounter link)
PUT    /api/v1/perio-exams/:id/teeth/:toothNumber     # Save one tooth + its six sites (rule P4)
POST   /api/v1/perio-exams/:id/complete               # Draft → completed (rule P7)
POST   /api/v1/perio-exams/:id/reopen                 # Completed → draft (rule P8)
DELETE /api/v1/perio-exams/:id                        # Soft-delete a never-completed draft
```

---

## 11. Module 7 — Treatment Plans

### Entities

#### TreatmentPlan

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          |                                    |
| patient_id         | UUID      | FK → Patient         |                                    |
| provider_id        | UUID      | FK → User (provider) | Created by                         |
| encounter_id       | UUID      | FK → Encounter (opt.)| Originated from encounter          |
| plan_number        | String    | Unique, auto-gen     | e.g., "TP-00001"                   |
| title              | String    | Required             | Plan title                         |
| description        | Text      | Optional             | Plan description                   |
| status             | Enum      | draft/presented/accepted/in_progress/completed/cancelled |  |
| total_estimated    | Decimal   | Computed             | Sum of all planned procedure costs |
| total_discount     | Decimal   | Default: 0           | Plan-level discount                |
| total_final        | Decimal   | Computed             | total_estimated - total_discount   |
| notes              | Text      | Optional             |                                    |
| presented_at       | Timestamp | Optional             | When presented to patient          |
| accepted_at        | Timestamp | Optional             | When patient accepted              |
| acknowledgment_method | Enum   | verbal/signed (opt.) | *v1.3* — how the patient acknowledged the plan (rule 3); set on accept |
| acknowledgment_note | Text     | Optional             | *v1.3* — e.g. who witnessed a verbal acceptance |
| acknowledgment_document_id | UUID | FK → Document (opt.) | *v1.7* — the signed consent form filed on a *signed* acceptance (rule 3) |
| completed_at       | Timestamp | Optional             | When all procedures done           |
| cancelled_at       | Timestamp | Optional             | *v1.3* — when the plan was cancelled |
| cancel_reason      | Text      | Optional             | *v1.3* — required when cancelling  |
| amends_plan_id     | UUID      | FK → TreatmentPlan (opt.) | *v1.3* — the plan this one amends (§21 Treatment Plan edge case 2, rule 14) |
| created_at         | Timestamp | Auto                 |                                    |
| updated_at         | Timestamp | Auto                 |                                    |

#### TreatmentPhase

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| treatment_plan_id  | UUID      | FK → TreatmentPlan   |                                    |
| phase_number       | Integer   | Required             | Order (1, 2, 3...)                 |
| name               | String    | Required             | e.g., "Phase 1 — Initial"         |
| description        | Text      | Optional             |                                    |
| status             | Enum      | pending/in_progress/completed | *v1.3*: derived from its planned procedures |
| sort_order         | Integer   | Required             | Display order                      |
| created_at         | Timestamp | Auto                 | *v1.3*                             |
| updated_at         | Timestamp | Auto                 | *v1.3*                             |
| deleted_at         | Timestamp | Optional             | *v1.3* — soft delete (removal from a draft plan) |

#### PlannedProcedure

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| treatment_phase_id | UUID      | FK → TreatmentPhase  |                                    |
| service_id         | UUID      | FK → Service (opt.)  | *v1.3*: optional — a standalone item needs `name` and `estimated_price` (as procedures, §9) |
| provider_id        | UUID      | FK → User (opt.)     | Assigned provider                  |
| tooth_number       | Integer   | Optional             | For dental                         |
| tooth_surfaces     | String[]  | Optional             |                                    |
| dental_kind        | Enum      | DentalProcedureKind (opt.) | *v1.2* — pre-filled from `Service.dental_kind`; drives the planned drawing (§10) |
| name               | String    | Required             | Procedure name                     |
| estimated_price    | Decimal   | Required             |                                    |
| discount           | Decimal   | Default: 0           |                                    |
| final_price        | Decimal   | Computed             |                                    |
| status             | Enum      | planned/scheduled/completed/cancelled |                   |
| scheduled_date     | Date      | Optional             | When it's scheduled                |
| completed_date     | Date      | Optional             | When it was completed              |
| procedure_id       | UUID      | FK → Procedure (opt.)| Link to actual procedure record    |
| notes              | Text      | Optional             |                                    |
| sort_order         | Integer   | Required             | Display order within phase         |
| source_planned_procedure_id | UUID | FK → PlannedProcedure (opt.) | *v1.3* — on an amendment's copy, the original item it was copied from (rule 14) |
| created_at         | Timestamp | Auto                 |                                    |
| updated_at         | Timestamp | Auto                 |                                    |
| deleted_at         | Timestamp | Optional             | *v1.3* — soft delete (removal from a draft plan) |

### Treatment Plan Status State Machine

```
┌─────────┐    ┌────────────┐    ┌──────────┐    ┌─────────────┐    ┌───────────┐
│  Draft  ├───►│ Presented  ├───►│ Accepted ├───►│ In Progress ├───►│ Completed │
└────┬────┘    └─────┬──────┘    └────┬─────┘    └──────┬──────┘    └───────────┘
     │               │               │                  │
     ▼               ▼               ▼                  ▼
┌───────────┐  ┌───────────┐  ┌───────────┐     ┌───────────┐
│ Cancelled │  │ Cancelled │  │ Cancelled │     │ Cancelled │
└───────────┘  └───────────┘  └───────────┘     └───────────┘
```

> *v1.3*: **Completed → In Progress** is allowed only as the automatic correction of rule 15 (the
> procedure that completed a planned procedure is cancelled or unlinked). No other transition leaves
> Completed or Cancelled.
>
> Planned procedure: Planned → Scheduled (a `scheduled_date` is set) → Completed; Scheduled → Planned
> when the date is cleared; Planned/Scheduled → Cancelled; *v1.3*: Completed → Scheduled/Planned (or
> → Cancelled in a closed plan) only through rule 15.

### Business Rules

1. A Treatment Plan starts as "Draft".
2. Moving to "Presented" records the `presented_at` timestamp. *v1.3*: requires at least one non-cancelled planned procedure.
3. Moving to "Accepted" records the `accepted_at` timestamp and requires patient acknowledgment (verbal or signed). *v1.3*: stored as `acknowledgment_method` (+ optional `acknowledgment_note`); a signed form is uploaded through Documents (§16). *v1.7*: a *signed* acceptance may name `acknowledgment_document_id` — a non-archived `consent_form` document of the same patient that the caller may see (§16 rule 8), typically uploaded from the acceptance dialog just before; it is optional. Archiving that document later does not clear the reference. On the patient profile's chart, a single selected tooth offers planning like several teeth (bulk planned procedures with one tooth).
4. A plan moves to "In Progress" when the first planned procedure is scheduled or completed.
5. A plan moves to "Completed" when all non-cancelled planned procedures are completed. *v1.3*: at least one must be completed — a plan whose items were all cancelled is never completed automatically.
6. `total_estimated` is always the sum of all `PlannedProcedure.final_price`. *v1.3*: of all **non-cancelled** planned procedures; `final_price = estimated_price − discount` (0 ≤ discount ≤ estimated_price) and 0 ≤ `total_discount` ≤ `total_estimated`, so `total_final` is never negative. An explicit edit that would break the bound is refused; when cancelling items lowers `total_estimated` below a locked (rule 12) or cascaded discount, `total_discount` is reduced to `total_estimated` automatically (audited).
7. When a PlannedProcedure is completed (via a Procedure in an Encounter), its `procedure_id` is set and status updated.
8. Only Draft plans can have procedures added/removed freely. Accepted plans require Admin approval for modifications. *v1.3*: "Admin approval" means the change is made by an Owner or Admin (as the §21 Appointment double-booking override); it applies to Presented, Accepted and In Progress plans (content: adding, cancelling or re-targeting planned procedures; adding, renaming, re-ordering or removing phases). Outside Draft, planned procedures are cancelled, never removed, and a phase can be removed only while empty. Any writer may still change plan title/description/notes and item notes, and — on Accepted/In Progress plans — an item's assigned provider and `scheduled_date`. Completed and Cancelled plans are read-only.
9. Financial data from the treatment plan feeds into Invoice generation.
10. A patient can have multiple active treatment plans.
11. *v1.2*: the patient's odontogram shows open (`planned` / `scheduled`) planned procedures with a `tooth_number`, from plans that are neither `draft` nor `cancelled`, as **planned** work — drawn by `dental_kind` in a style distinct from existing work. Planned items are returned only to callers with `treatment_plans:read`. When the planned procedure is completed through an encounter procedure, its planned mark gives way to the drawn existing work.
12. *v1.3*: on Accepted and In Progress plans, `estimated_price` and `discount` of every planned procedure and the plan's `total_discount` are locked for everyone (§21 Treatment Plan edge case 1); an item an Owner/Admin adds after acceptance is priced when added and locked from then on. The only automatic exception is the discount reduction of rule 6.
13. *v1.3*: an encounter procedure may name a `planned_procedure_id` only when the planned procedure belongs to the same patient, its plan is Accepted or In Progress, and it is open (planned/scheduled — a completed one is already linked), and only for callers who also hold `treatment_plans:write` (clearing an existing link needs it too; a save that leaves the link unchanged — including cancelling or re-completing the procedure — or has none, needs no plan permission and is never refused because of the plan: if the item can no longer be completed, the link completes nothing); a procedure of a cancelled encounter never completes one. The procedure's `treatment_plan_id` is taken from the planned procedure; the planned procedure becomes Completed with `completed_date` = the encounter date. When the procedure creates a `ToothProcedure`, its kind is the chosen kind, else the planned procedure's `dental_kind`, else the service's, else `other`.
14. *v1.3* — amendment (§21 Treatment Plan edge case 2): a writer may amend a Presented, Accepted or In Progress plan. The amendment is a new Draft plan (`amends_plan_id` = original) copying the original's title, phases and open planned procedures without their `scheduled_date` (each copy records `source_planned_procedure_id`); completed and cancelled items are not copied. A plan has at most one pending (not Accepted, not Cancelled) amendment. The original stays fully usable until the amendment is accepted; then, if the original is still Presented, Accepted or In Progress, its open items are cancelled and it becomes Completed if it has at least one completed item, otherwise Cancelled (an original already Completed or Cancelled is left as it is). The amendment lists its copies whose originals were completed meanwhile (`superseded_items`).
15. *v1.3* — correction: when a procedure linked to a planned procedure is cancelled, unlinked or re-linked, or its open encounter is cancelled, the planned procedure returns to Scheduled (if it has a `scheduled_date`) or Planned and loses `procedure_id` and `completed_date`; its phase is recomputed and a Completed plan returns to In Progress (clearing `completed_at`). **Exception**: in a Cancelled plan, or an original whose amendment has been accepted (rule 14 — at any time, whatever the amendment's status now), the planned procedure becomes Cancelled instead and the plan's status does not change. Reopening a completed encounter changes nothing, and procedures of a cancelled encounter never (re)complete a planned procedure.
16. *v1.3*: the Receptionist's (b) *summary* read of Treatment Plans (§20) is a full read — no plan fields are hidden.

### API Endpoints

```
POST   /api/v1/treatment-plans                     # Create treatment plan
GET    /api/v1/treatment-plans                      # List treatment plans
GET    /api/v1/treatment-plans/:id                   # Get treatment plan details
PUT    /api/v1/treatment-plans/:id                   # Update treatment plan
POST   /api/v1/treatment-plans/:id/present           # Present to patient
POST   /api/v1/treatment-plans/:id/accept            # Patient accepts (v1.7: optional acknowledgment_document_id — rule 3)
POST   /api/v1/treatment-plans/:id/cancel            # Cancel plan

POST   /api/v1/treatment-plans/:id/phases            # Add phase
PUT    /api/v1/treatment-phases/:id                   # Update phase
DELETE /api/v1/treatment-phases/:id                   # Remove phase

POST   /api/v1/treatment-phases/:id/procedures        # Add planned procedure
PUT    /api/v1/planned-procedures/:id                  # Update planned procedure
DELETE /api/v1/planned-procedures/:id                  # Remove planned procedure
POST   /api/v1/planned-procedures/:id/complete         # Mark as completed

POST   /api/v1/treatment-plans/:id/amend              # Create an amended version (v1.3, rule 14)
POST   /api/v1/treatment-phases/:id/procedures/bulk   # One planned procedure per selected tooth, all-or-nothing (v1.3)
```

---

## 12. Module 8 — Billing & Payments

### Entities

#### Service (Service Catalog)

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          |                                    |
| category_id        | UUID      | FK → ServiceCategory |                                    |
| code               | String    | Optional, unique/org | Service code                       |
| name               | String    | Required             |                                    |
| name_ar            | String    | Optional             |                                    |
| description        | Text      | Optional             |                                    |
| specialty          | String    | Optional             | e.g., "dental", "general"          |
| dental_kind        | Enum      | DentalProcedureKind (opt.) | *v1.2* — what a dental service does to a tooth (§10); pre-fills procedures and planned procedures |
| default_price      | Decimal   | Required             |                                    |
| duration           | Integer   | Optional             | Default duration in minutes        |
| is_active          | Boolean   | Default: true        |                                    |
| created_at         | Timestamp | Auto                 |                                    |
| updated_at         | Timestamp | Auto                 |                                    |

#### ServiceCategory

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| organization_id    | UUID      | FK → Organization    |                                    |
| name               | String    | Required             | e.g., "Preventive", "Restorative" |
| name_ar            | String    | Optional             |                                    |
| sort_order         | Integer   | Default: 0           |                                    |

#### Invoice

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          |                                    |
| patient_id         | UUID      | FK → Patient         |                                    |
| treatment_plan_id  | UUID      | FK → TreatmentPlan (opt.) | If from a treatment plan      |
| encounter_id       | UUID      | FK → Encounter (opt.)| If from an encounter               |
| invoice_number     | String    | Unique, auto-gen     | e.g., "INV-2026-00001"            |
| invoice_date       | Date      | Default: today       |                                    |
| due_date           | Date      | Optional             |                                    |
| subtotal           | Decimal   | Computed             | Sum of items before discount       |
| discount_amount    | Decimal   | Default: 0           | Invoice-level discount             |
| discount_type      | Enum      | fixed/percentage     |                                    |
| tax_amount         | Decimal   | Default: 0           | Tax (VAT)                          |
| total              | Decimal   | Computed             | subtotal - discount + tax          |
| paid_amount        | Decimal   | Computed             | Sum of payments                    |
| balance            | Decimal   | Computed             | total - paid_amount                |
| status             | Enum      | draft/issued/partially_paid/paid/overdue/cancelled/refunded |  |
| notes              | Text      | Optional             |                                    |
| created_by         | UUID      | FK → User            |                                    |
| created_at         | Timestamp | Auto                 |                                    |
| updated_at         | Timestamp | Auto                 |                                    |

#### InvoiceItem

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| invoice_id         | UUID      | FK → Invoice         |                                    |
| service_id         | UUID      | FK → Service (opt.)  |                                    |
| procedure_id       | UUID      | FK → Procedure (opt.)| If from a performed procedure      |
| description        | String    | Required             | Item description                   |
| quantity           | Integer   | Default: 1           |                                    |
| unit_price         | Decimal   | Required             |                                    |
| discount           | Decimal   | Default: 0           | Item-level discount                |
| total              | Decimal   | Computed             | (unit_price * quantity) - discount  |
| tooth_number       | Integer   | Optional             | For dental line items              |

#### Payment

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| invoice_id         | UUID      | FK → Invoice         |                                    |
| patient_id         | UUID      | FK → Patient         | Denormalized                       |
| payment_number     | String    | Unique, auto-gen     | e.g., "PAY-00001"                  |
| amount             | Decimal   | Required, > 0        |                                    |
| payment_method     | Enum      | cash/card/bank_transfer/insurance/other |                  |
| payment_date       | Date      | Default: today       |                                    |
| reference_number   | String    | Optional             | Card transaction ref, etc.         |
| notes              | Text      | Optional             |                                    |
| status             | Enum      | completed/refunded   |                                    |
| refund_reason      | Text      | Optional             | If refunded                        |
| received_by        | UUID      | FK → User            | Who received the payment           |
| created_at         | Timestamp | Auto                 |                                    |

### Invoice Status State Machine

```
┌─────────┐    ┌────────┐    ┌──────────────────┐    ┌──────┐
│  Draft  ├───►│ Issued ├───►│ Partially Paid   ├───►│ Paid │
└────┬────┘    └───┬────┘    └──────────────────┘    └──────┘
     │             │
     ▼             ▼
┌───────────┐ ┌─────────┐
│ Cancelled │ │ Overdue │ (auto, if past due_date with balance > 0)
└───────────┘ └─────────┘
```

### Business Rules

1. Invoice `subtotal` = sum of all `InvoiceItem.total`.
2. Invoice `total` = subtotal - discount_amount + tax_amount.
3. Invoice `paid_amount` = sum of all `Payment.amount` where status = "completed".
4. Invoice `balance` = total - paid_amount.
5. When a payment is added:
   - If `balance` == 0 -> status = "paid"
   - If `balance` > 0 && `paid_amount` > 0 -> status = "partially_paid"
6. Partial payments are allowed — the patient pays what they can.
7. Refunds create a new Payment record with negative amount and status "refunded" (or a dedicated Refund entity).
8. A cancelled invoice cannot receive new payments.
9. Invoice numbers are sequential per year per organization (e.g., "INV-2026-00001").
10. Tax rate is configurable per organization (default: 15% VAT for Saudi Arabia).
11. Service prices at time of invoice are snapshots — changing the service price doesn't affect existing invoices.

### API Endpoints

```
GET    /api/v1/services                            # List services
POST   /api/v1/services                            # Create service
PUT    /api/v1/services/:id                         # Update service
DELETE /api/v1/services/:id                         # Deactivate service

GET    /api/v1/service-categories                   # List categories
POST   /api/v1/service-categories                   # Create category

POST   /api/v1/invoices                            # Create invoice
GET    /api/v1/invoices                             # List invoices
GET    /api/v1/invoices/:id                          # Get invoice details
PUT    /api/v1/invoices/:id                          # Update invoice (draft only)
POST   /api/v1/invoices/:id/issue                    # Issue invoice
POST   /api/v1/invoices/:id/cancel                   # Cancel invoice

POST   /api/v1/invoices/:id/items                    # Add invoice item
PUT    /api/v1/invoice-items/:id                     # Update item
DELETE /api/v1/invoice-items/:id                     # Remove item

POST   /api/v1/invoices/:id/payments                 # Record payment
GET    /api/v1/payments                              # List payments
POST   /api/v1/payments/:id/refund                   # Refund payment

GET    /api/v1/patients/:id/balance                   # Patient financial summary
GET    /api/v1/patients/:id/outstanding                # Outstanding invoices
```

---

## 13. Module 9 — Communication Center

### Entities

#### MessageTemplate

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| organization_id    | UUID      | FK → Organization    |                                    |
| name               | String    | Required             | Template name                      |
| type               | Enum      | appointment_reminder/appointment_confirmation/follow_up/payment_reminder/general/report |  |
| channel            | Enum      | whatsapp/sms/email   | Target channel                     |
| subject            | String    | Optional             | For email                          |
| body               | Text      | Required             | Message body with placeholders     |
| variables          | String[]  | Optional             | e.g., ["patient_name","appointment_date"] |
| language           | String    | Default: "ar"        |                                    |
| is_active          | Boolean   | Default: true        |                                    |
| created_at         | Timestamp | Auto                 |                                    |

#### Message

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          |                                    |
| patient_id         | UUID      | FK → Patient         |                                    |
| template_id        | UUID      | FK → MessageTemplate (opt.) |                              |
| sent_by            | UUID      | FK → User            |                                    |
| channel            | Enum      | whatsapp/sms/email   |                                    |
| recipient          | String    | Required             | Phone number or email              |
| subject            | String    | Optional             |                                    |
| body               | Text      | Required             | Rendered message content           |
| status             | Enum      | queued/sent/delivered/failed/read |                        |
| sent_at            | Timestamp | Optional             |                                    |
| delivered_at       | Timestamp | Optional             |                                    |
| read_at            | Timestamp | Optional             |                                    |
| error_message      | Text      | Optional             | If failed, why                     |
| related_entity_type| String    | Optional             | e.g., "appointment", "invoice"     |
| related_entity_id  | UUID      | Optional             | ID of the related entity           |
| created_at         | Timestamp | Auto                 |                                    |

#### Notification (Internal/System)

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| user_id            | UUID      | FK → User            | Recipient user                     |
| title              | String    | Required             |                                    |
| body               | Text      | Required             |                                    |
| type               | Enum      | appointment/payment/system/alert |                         |
| is_read            | Boolean   | Default: false       |                                    |
| action_url         | String    | Optional             | Deep link to related page          |
| created_at         | Timestamp | Auto                 |                                    |

### Message Template Placeholders

```
{{patient_name}}
{{patient_first_name}}
{{appointment_date}}
{{appointment_time}}
{{doctor_name}}
{{clinic_name}}
{{branch_name}}
{{branch_phone}}
{{invoice_amount}}
{{outstanding_balance}}
{{follow_up_date}}
{{custom_message}}
```

### Automated Triggers (Background Jobs)

| Trigger                        | Channel           | Template Type              |
| ------------------------------ | ----------------- | -------------------------- |
| Appointment created            | WhatsApp/SMS      | appointment_confirmation   |
| 24h before appointment         | WhatsApp/SMS      | appointment_reminder       |
| 2h before appointment          | WhatsApp/SMS      | appointment_reminder       |
| Invoice issued                 | WhatsApp/Email    | payment_reminder           |
| Invoice overdue (configurable) | WhatsApp/SMS      | payment_reminder           |
| Follow-up date reached         | WhatsApp/SMS      | follow_up                  |

### Business Rules

1. All automated messages check `MarketingConsent` before sending.
2. Appointment reminders only sent for status = "Scheduled" or "Confirmed".
3. Message templates support Arabic and English.
4. Failed messages are retried up to 3 times with exponential backoff.
5. Users can send manual messages from the Patient Profile directly.
6. All messages are logged in the patient's communication history.
7. WhatsApp integration uses the WhatsApp Business API (external service — configured via environment variables).
8. SMS integration uses a configurable SMS gateway.
9. Email uses SMTP or a transactional email service (e.g., SendGrid).

### API Endpoints

```
GET    /api/v1/message-templates                    # List templates
POST   /api/v1/message-templates                    # Create template
PUT    /api/v1/message-templates/:id                 # Update template

POST   /api/v1/messages/send                        # Send message to patient
GET    /api/v1/patients/:id/messages                 # Patient's message history
GET    /api/v1/messages                              # All messages (filterable)

GET    /api/v1/notifications                         # Current user's notifications
PUT    /api/v1/notifications/:id/read                # Mark as read
PUT    /api/v1/notifications/read-all                # Mark all as read
```

### Redis Usage

- Message queue (Bull) for async message sending.
- Rate limiting on message sending (prevent spam).
- Cache notification count per user (TTL: 1 min).

---

## 14. Module 10 — Patient Segmentation & Marketing Consent

### Entities

#### MarketingConsent

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| patient_id         | UUID      | FK → Patient, unique | One consent record per patient     |
| whatsapp_opt_in    | Boolean   | Default: true        |                                    |
| sms_opt_in         | Boolean   | Default: true        |                                    |
| email_opt_in       | Boolean   | Default: true        |                                    |
| marketing_opt_in   | Boolean   | Default: false       | Explicit marketing consent         |
| consent_date       | Timestamp | Auto                 | When consent was recorded          |
| updated_at         | Timestamp | Auto                 |                                    |

#### SavedSegment

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| organization_id    | UUID      | FK → Organization    |                                    |
| name               | String    | Required             | Segment name                       |
| description        | Text      | Optional             |                                    |
| filters            | JSONB     | Required             | Filter criteria (stored as JSON)   |
| patient_count      | Integer   | Computed             | Last calculated count              |
| created_by         | UUID      | FK → User            |                                    |
| created_at         | Timestamp | Auto                 |                                    |
| updated_at         | Timestamp | Auto                 |                                    |

### Segmentation Filter Schema

```json
{
  "conditions": [
    { "field": "gender", "operator": "eq", "value": "female" },
    { "field": "age", "operator": "gt", "value": 30 },
    { "field": "last_visit_date", "operator": "lt", "value": "2026-03-01" },
    { "field": "tags", "operator": "contains", "value": "orthodontics" },
    { "field": "city", "operator": "eq", "value": "Riyadh" }
  ],
  "logic": "AND"
}
```

### Supported Filter Fields

| Field               | Operators                    |
| ------------------- | ---------------------------- |
| gender              | eq                           |
| age (computed)      | eq, gt, lt, gte, lte         |
| city                | eq, in                       |
| country             | eq, in                       |
| tags                | contains, not_contains       |
| referral_source     | eq, in                       |
| registration_date   | gt, lt, between              |
| last_visit_date     | gt, lt, between, is_null     |
| total_visits        | eq, gt, lt                   |
| outstanding_balance | eq, gt, lt                   |
| marketing_opt_in    | eq                           |

### Business Rules

1. `marketing_opt_in` defaults to `false` — must be explicitly set.
2. Service communications (appointment reminders, payment reminders) use `whatsapp_opt_in`, `sms_opt_in`, `email_opt_in` — these default to `true`.
3. Marketing campaigns can only target patients with `marketing_opt_in = true`.
4. Saved segments are re-evaluated on demand (not materialized).
5. Segment results can be exported to CSV.
6. Segment results can be used as an audience for bulk messaging.

### API Endpoints

```
GET    /api/v1/patients/:id/consent                  # Get consent status
PUT    /api/v1/patients/:id/consent                  # Update consent

POST   /api/v1/segments/preview                      # Preview segment (run filters, return count + sample)
POST   /api/v1/segments                              # Save segment
GET    /api/v1/segments                               # List saved segments
GET    /api/v1/segments/:id                            # Get segment details + patients
PUT    /api/v1/segments/:id                            # Update segment
DELETE /api/v1/segments/:id                            # Delete segment

POST   /api/v1/segments/:id/export                    # Export to CSV
POST   /api/v1/segments/:id/send-message              # Bulk send to segment
```

---

## 15. Module 11 — Reporting Dashboard

### Daily Dashboard (Home Screen)

| Metric                   | Source                         |
| ------------------------ | ------------------------------ |
| Today's Appointments     | Appointments (today, all statuses) |
| Upcoming (next hour)     | Appointments (next 60 min)     |
| Checked-in / Waiting     | Appointments (status: checked_in) |
| Completed Today          | Appointments (status: completed, today) |
| Cancelled Today          | Appointments (status: cancelled, today) |
| No-shows Today           | Appointments (status: no_show, today) |
| New Patients Today       | Patients (registration_date = today) |
| Today's Revenue          | Payments (today, sum)          |
| Outstanding Payments     | Invoices (balance > 0, sum)    |

### Business Reports

#### Revenue Reports

| Report                 | Filters                        | Output                          |
| ---------------------- | ------------------------------ | ------------------------------- |
| Revenue by Date Range  | date_from, date_to             | Daily/weekly/monthly totals     |
| Revenue by Doctor      | date_from, date_to, provider_id | Revenue per provider           |
| Revenue by Service     | date_from, date_to             | Revenue per service/category    |
| Revenue by Payment Method | date_from, date_to          | Revenue per payment method      |

#### Appointment Reports

| Report                     | Filters                    | Output                          |
| -------------------------- | -------------------------- | ------------------------------- |
| Appointments by Status     | date_from, date_to         | Count per status                |
| Appointments by Doctor     | date_from, date_to         | Count per provider              |
| No-show Rate               | date_from, date_to         | No-shows / total                |
| Cancellation Rate          | date_from, date_to         | Cancellations / total           |

#### Patient Reports

| Report                     | Filters                    | Output                          |
| -------------------------- | -------------------------- | ------------------------------- |
| New vs Returning           | date_from, date_to         | Count of new vs returning       |
| Patient Acquisition        | date_from, date_to         | By referral source              |
| Patients with Balance      | min_balance                | List with outstanding amounts   |

### API Endpoints

```
GET    /api/v1/reports/dashboard                     # Daily dashboard metrics
GET    /api/v1/reports/revenue                       # Revenue report
GET    /api/v1/reports/revenue/by-doctor             # Revenue by doctor
GET    /api/v1/reports/revenue/by-service            # Revenue by service
GET    /api/v1/reports/appointments                  # Appointment stats
GET    /api/v1/reports/patients                      # Patient stats
GET    /api/v1/reports/no-shows                      # No-show report
GET    /api/v1/reports/outstanding                   # Outstanding balances
```

### Redis Caching Strategy

- Dashboard metrics cached (TTL: 5 min, invalidated on relevant changes).
- Report results cached per unique filter combination (TTL: 10 min).

---

## 16. Module 12 — Documents

### Entity

#### Document

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          |                                    |
| patient_id         | UUID      | FK → Patient         |                                    |
| encounter_id       | UUID      | FK → Encounter (opt.)| Linked to encounter                |
| uploaded_by        | UUID      | FK → User            |                                    |
| file_name          | String    | Required             | Original file name                 |
| file_path          | String    | Required             | Storage path / URL                 |
| file_size          | Integer   | Required             | File size in bytes                 |
| mime_type          | String    | Required             | e.g., "image/jpeg", "application/pdf" |
| category           | Enum      | xray/lab_report/prescription/consent_form/photo/scan/other |  |
| title              | String    | Optional             | Document title                     |
| description        | Text      | Optional             |                                    |
| tooth_numbers      | Integer[] | Default: empty       | *v1.4* (replaces `tooth_number`) — teeth shown, for X-rays and photos only (rule 6) |
| is_private         | Boolean   | Default: false       | Only visible to providers          |
| archived_at        | Timestamp | Optional             | *v1.4* — set when archived (rule 7), cleared on restore (rule 10) |
| archived_by        | UUID      | FK → User (opt.)     | *v1.4* — who archived it           |
| created_at         | Timestamp | Auto                 |                                    |
| updated_at         | Timestamp | Auto                 | *v1.4*                             |

### Business Rules

1. Supported file types: JPEG, PNG, PDF, DICOM (basic), TIFF.
2. Maximum file size: 20MB per file.
3. Files are stored on the local filesystem initially, with a path structure: `uploads/{org_id}/{patient_id}/{year}/{filename}`. *v1.4*: `{filename}` is generated by the system (never the uploaded name) and `{year}` is the upload year; the original name is kept in `file_name` and used for display and download.
4. Architecture must allow easy migration to S3-compatible storage.
5. Documents are displayed in the patient timeline.
6. X-rays can be tagged with a tooth number for dental chart association. *v1.4*: a document may be tagged with several teeth (`tooth_numbers`), on X-ray and photo documents only, using the §10 numbering (permanent 1–32, deciduous 51–55, 61–65, 71–75, 81–85); changing the category to anything else clears the tags.
7. Documents cannot be deleted, only marked as archived (for compliance).
8. Private documents (`is_private = true`) are only visible to providers and admins. *v1.4*: "providers" are users flagged `is_provider`, "admins" are users with the Owner or Admin role; privacy filters on top of Documents Read (§20). Only those users may set or clear `is_private`; for everyone else a private document is absent from every list, count, timeline and tooth view, and requests for it answer *not found*.
9. *v1.4*: editing metadata needs both Documents Read and Documents Upload (§20). Archiving and restoring additionally need the caller to be the document's `uploaded_by` user or an Owner/Admin. The file itself never changes after upload.
10. *v1.4*: an archived document can be restored (clears `archived_at` / `archived_by`). Archived documents stay viewable and downloadable but are read-only and hidden from the default list, the timeline and the tooth views.
11. *v1.4*: one document per file — a client may upload several files in one action with shared details, but each file is validated, stored and audited on its own, and a failed file never blocks the others.
12. *v1.4*: documents may be uploaded for patients of any status (active, inactive, deceased) — unlike new encounters and treatment plans.
13. *v1.4*: the file type is determined from the file's content (signature), not from its name or declared type; the stored `mime_type` is the detected type.
14. *v1.7*: archiving needs no separate confirmation step; the client offers *Undo* (a restore — rule 10) for 10 seconds after archiving, and *Restore* on archived rows. The dental chart shows which teeth have documents: per-tooth counts of the patient's **non-archived X-ray and photo** documents tagged with that tooth, counting only documents the caller may see (rule 8) and requiring Documents Read.

### API Endpoints

```
POST   /api/v1/documents/upload                     # Upload document
GET    /api/v1/patients/:id/documents                # List patient documents
GET    /api/v1/documents/:id                          # Get document metadata
GET    /api/v1/documents/:id/download                 # Download file
PUT    /api/v1/documents/:id                          # Update metadata
DELETE /api/v1/documents/:id                          # Archive document
POST   /api/v1/documents/:id/restore                  # Restore an archived document (v1.4)
GET    /api/v1/patients/:id/documents/tooth-counts   # v1.7 — per-tooth counts of visible X-rays/photos (rule 14)
```

---

## 17. Module 13 — Audit Log

### Entity

#### AuditLog

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| organization_id    | UUID      | FK → Organization    |                                    |
| branch_id          | UUID      | FK → Branch (opt.)   |                                    |
| user_id            | UUID      | FK → User            | Who performed the action           |
| action             | Enum      | create/read/update/delete/login/logout/export/print |      |
| entity_type        | String    | Required             | e.g., "patient", "appointment"     |
| entity_id          | UUID      | Required             | ID of affected entity              |
| description        | String    | Required             | Human-readable action description  |
| changes            | JSONB     | Optional             | Before/after values for updates    |
| ip_address         | String    | Optional             | Client IP                          |
| user_agent         | String    | Optional             | Client user agent                  |
| created_at         | Timestamp | Auto                 | When the action occurred           |

### Changes JSON Structure

```json
{
  "field_name": {
    "before": "old_value",
    "after": "new_value"
  },
  "another_field": {
    "before": "old",
    "after": "new"
  }
}
```

### Implementation

- Audit logging is implemented as **Express middleware** that automatically captures:
  - All write operations (POST, PUT, PATCH, DELETE).
  - Login/logout events.
  - Sensitive read operations (patient records, financial data).
- The audit service compares before/after states for updates and stores the diff.
- Audit logs are **write-only** — they cannot be updated or deleted.
- Audit log writes are non-blocking (queued via Redis/Bull) to avoid impacting request latency.

### API Endpoints

```
GET    /api/v1/audit-logs                            # List audit logs (admin only)
GET    /api/v1/audit-logs/entity/:type/:id            # Logs for a specific entity
GET    /api/v1/audit-logs/user/:id                    # Logs for a specific user
```

### Business Rules

1. Audit logs are immutable — no update or delete allowed.
2. Audit log storage should be considered for archival after 2 years (future).
3. Only Admin and Owner roles can view audit logs.
4. Audit logs include the IP address and user agent for security tracing.
5. Password fields are never logged in the `changes` field.

---

## 18. Core Workflows & State Machines

### Primary Workflow (End-to-End)

```
┌─────────────────────────────────────────────────────────────────────┐
│                     PATIENT JOURNEY (MVP)                          │
├─────────────────────────────────────────────────────────────────────┤
│                                                                     │
│  ┌──────────┐    ┌──────────────┐    ┌───────────────┐              │
│  │ Register │───►│ Book Appt.   │───►│ Confirm (auto)│              │
│  │ Patient  │    │              │    │ via WhatsApp  │              │
│  └──────────┘    └──────────────┘    └───────┬───────┘              │
│                                              │                      │
│                                    ┌─────────▼─────────┐            │
│                                    │ Reminder (24h/2h) │            │
│                                    │ via WhatsApp      │            │
│                                    └─────────┬─────────┘            │
│                                              │                      │
│  ┌──────────────┐    ┌───────────────────────▼──────┐               │
│  │ Patient      │───►│ Check-in at Reception       │               │
│  │ Arrives      │    │ Appt -> Checked-in           │               │
│  └──────────────┘    └──────────────┬───────────────┘               │
│                                     │                               │
│                      ┌──────────────▼───────────────┐               │
│                      │ Doctor Opens Encounter       │               │
│                      │ Appt -> In-progress           │               │
│                      └──────────────┬───────────────┘               │
│                                     │                               │
│                      ┌──────────────▼───────────────┐               │
│                      │ Clinical Workflow:            │               │
│                      │  - Chief Complaint            │               │
│                      │  - Examination                │               │
│                      │  - Diagnosis                  │               │
│                      │  - Dental Chart Update        │               │
│                      │  - Procedures                 │               │
│                      │  - Treatment Plan Update      │               │
│                      │  - Documents / X-rays         │               │
│                      │  - Follow-up Decision         │               │
│                      └──────────────┬───────────────┘               │
│                                     │                               │
│                      ┌──────────────▼───────────────┐               │
│                      │ Complete Encounter            │               │
│                      │ Appt -> Completed              │               │
│                      └──────────────┬───────────────┘               │
│                                     │                               │
│          ┌──────────────────────────┼──────────────────┐            │
│          │                          │                  │            │
│  ┌───────▼───────┐     ┌───────────▼──────┐   ┌──────▼──────┐     │
│  │ Generate      │     │ Book Follow-up   │   │ Send Report │     │
│  │ Invoice       │     │ Appointment      │   │ via WhatsApp│     │
│  └───────┬───────┘     └──────────────────┘   └─────────────┘     │
│          │                                                         │
│  ┌───────▼───────┐                                                 │
│  │ Record        │                                                 │
│  │ Payment       │                                                 │
│  └───────┬───────┘                                                 │
│          │                                                         │
│  ┌───────▼────────────┐                                            │
│  │ Payment Reminder   │ (if balance > 0, periodic)                 │
│  │ via WhatsApp       │                                            │
│  └────────────────────┘                                            │
│                                                                     │
└─────────────────────────────────────────────────────────────────────┘
```

### State Machines Summary

| Entity         | States                                                        |
| -------------- | ------------------------------------------------------------- |
| Appointment    | Scheduled -> Confirmed -> Checked-in -> In-progress -> Completed |
|                | *v1.5*: Scheduled -> Checked-in (unconfirmed arrival)          |
|                | Any (pre-complete) -> Cancelled / No-show                     |
| Encounter      | In-progress -> Completed -> (Cancelled)                        |
| Periodontal Exam | Draft -> Completed -> (Draft, Owner/Admin reopen) (*v1.12*)  |
| Treatment Plan | Draft -> Presented -> Accepted -> In Progress -> Completed    |
|                | Any -> Cancelled                                               |
|                | *v1.3*: Completed -> In Progress (correction only, §11 rule 15) |
| Planned Proc.  | Planned -> Scheduled -> Completed -> (Cancelled)              |
|                | *v1.3*: Scheduled -> Planned; Completed -> Scheduled/Planned, or -> Cancelled in a closed plan (correction only, §11 rule 15) |
| Invoice        | Draft -> Issued -> Partially Paid -> Paid                    |
|                | Draft/Issued -> Cancelled; Issued -> Overdue                  |
| Message        | Queued -> Sent -> Delivered -> Read; Queued -> Failed          |
| Waitlist       | Waiting -> Contacted -> Booked -> (Expired)                   |

---

## 19. Database Design Overview

### Schema Strategy

- **PostgreSQL** with UUID primary keys.
- **Soft deletes** via `deleted_at` timestamp (nullable) on core entities.
- **Multi-tenancy** via `organization_id` on root entities, `branch_id` on operational entities.
- **Timestamps** (`created_at`, `updated_at`) on all tables.
- **JSONB** for flexible data: `changes` in audit logs, `filters` in segments, `metadata` for extensibility.
- **Enums** stored as PostgreSQL ENUMs or string columns with application-level validation.

### Indexing Strategy

| Table           | Index                                          | Type       |
| --------------- | ---------------------------------------------- | ---------- |
| patients        | (branch_id, status)                            | B-Tree     |
| patients        | (phone)                                        | B-Tree     |
| patients        | (first_name, last_name)                        | GIN (trgm) |
| patients        | (patient_number)                               | Unique     |
| appointments    | (branch_id, date, status)                      | B-Tree     |
| appointments    | (provider_id, date)                            | B-Tree     |
| appointments    | (patient_id)                                   | B-Tree     |
| encounters      | (patient_id, encounter_date)                   | B-Tree     |
| invoices        | (patient_id, status)                           | B-Tree     |
| invoices        | (branch_id, invoice_date)                      | B-Tree     |
| payments        | (invoice_id)                                   | B-Tree     |
| audit_logs      | (entity_type, entity_id)                       | B-Tree     |
| audit_logs      | (user_id, created_at)                          | B-Tree     |
| messages        | (patient_id, created_at)                       | B-Tree     |
| tooth_records   | (dental_chart_id, tooth_number)                | Unique     |
| treatment_plans | (patient_id, status)                           | B-Tree (*v1.3*) |
| treatment_plans | (branch_id, status, created_at)                | B-Tree (*v1.3*) |
| planned_procedures | (treatment_phase_id, sort_order)            | B-Tree (*v1.3*) |
| planned_procedures | (procedure_id)                              | Unique (*v1.3*) |
| documents       | (patient_id, created_at)                       | B-Tree (*v1.4*) |
| documents       | (encounter_id)                                 | B-Tree (*v1.4*) |
| waitlist_entries | (appointment_id)                              | Unique (*v1.7*) |
| clinical_catalog_items | (organization_id, code_system, code)     | Unique (*v1.10*) |
| clinical_catalog_items | (organization_id, kind, is_active)       | B-Tree (*v1.10*) |
| clinical_catalog_items | (search_text)                            | GIN trigram (*v1.10*) |
| diagnoses       | (catalog_item_id, created_at)                  | B-Tree (*v1.10*) |
| perio_exams     | (patient_id, exam_date)                        | B-Tree (*v1.12*) |
| perio_exams     | (encounter_id)                                 | B-Tree (*v1.12*) |
| perio_tooth_readings | (perio_exam_id, tooth_number)             | Unique (*v1.12*) |
| perio_sites     | (tooth_reading_id, site)                       | Unique (*v1.12*) |
| visit_intakes   | (appointment_id)                               | Unique (*v1.15*) |
| visit_intakes   | (encounter_id)                                 | Unique (*v1.15*) |
| visit_intakes   | (patient_id, created_at)                       | B-Tree (*v1.15*) |
| encounters      | (branch_id, follow_up_needed, follow_up_date)  | B-Tree (*v1.15*) |

### Migrations

All schema changes are managed through versioned migration files:

```
migrations/
├── 001_create_organizations.sql
├── 002_create_branches.sql
├── 003_create_users_roles.sql
├── 004_create_patients.sql
├── 005_create_appointments.sql
├── 006_create_encounters.sql
├── 007_create_dental.sql
├── 008_create_treatment_plans.sql
├── 009_create_billing.sql
├── 010_create_communication.sql
├── 011_create_documents.sql
├── 012_create_audit_logs.sql
├── 013_create_segmentation.sql
└── 014_seed_default_data.sql
```

---

## 20. Permission Matrix

### Resource x Action x Role

| Resource          | Action | Owner | Admin | Doctor | Assistant | Receptionist | Accountant |
| ----------------- | ------ | ----- | ----- | ------ | --------- | ------------ | ---------- |
| Organization      | Read   | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Organization      | Write  | ✅     | ❌     | ❌      | ❌         | ❌            | ❌          |
| Branch            | Read   | ✅     | ✅     | ✅      | ✅         | ✅            | ✅          |
| Branch            | Write  | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Users             | Read   | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Users             | Write  | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Roles             | Read   | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Roles             | Write  | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Patients          | Read   | ✅     | ✅     | ✅      | ✅         | ✅            | ✅          |
| Patients          | Create | ✅     | ✅     | ❌      | ❌         | ✅            | ❌          |
| Patients          | Update | ✅     | ✅     | ❌      | ❌         | ✅            | ❌          |
| Patients          | Delete | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Appointments      | Read   | ✅     | ✅     | ✅ (a)  | ✅ (a)     | ✅            | ❌          |
| Appointments      | Create | ✅     | ✅     | ✅      | ❌         | ✅            | ❌          |
| Appointments      | Update | ✅     | ✅     | ✅ (a)  | ❌         | ✅            | ❌          |
| Appointments      | Delete | ✅     | ✅     | ❌      | ❌         | ✅            | ❌          |
| Encounters        | Read   | ✅     | ✅     | ✅ (a)  | ✅ (a)     | ❌            | ❌          |
| Encounters        | Create | ✅     | ✅     | ✅      | ❌         | ❌            | ❌          |
| Encounters        | Update | ✅     | ✅     | ✅ (a)  | ❌         | ❌            | ❌          |
| Encounters        | Record findings | ✅ | ✅    | ✅ (a)  | ✅ (d)     | ❌            | ❌          |
| Encounters        | Record intake | ✅  | ✅     | ✅ (a)  | ✅ (e)     | ✅ (f)        | ❌          |
| Follow-ups        | Read   | ✅     | ✅     | ✅ (a)  | ❌         | ✅            | ❌          |
| Clinical Catalog  | Read   | ✅     | ✅     | ✅      | ✅         | ❌            | ❌          |
| Clinical Catalog  | Write  | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Perio Chart       | Read   | ✅     | ✅     | ✅      | ✅         | ❌            | ❌          |
| Perio Chart       | Write  | ✅     | ✅     | ✅      | ✅         | ❌            | ❌          |
| Perio Chart       | Reopen | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Dental Chart      | Read   | ✅     | ✅     | ✅      | ✅         | ❌            | ❌          |
| Dental Chart      | Write  | ✅     | ✅     | ✅      | ❌         | ❌            | ❌          |
| Treatment Plans   | Read   | ✅     | ✅     | ✅      | ✅         | ✅ (b)        | ✅          |
| Treatment Plans   | Write  | ✅     | ✅     | ✅      | ❌         | ❌            | ❌          |
| Services          | Read   | ✅     | ✅     | ✅      | ✅         | ✅            | ✅          |
| Services          | Write  | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Invoices          | Read   | ✅     | ✅     | ✅ (b)  | ❌         | ✅            | ✅          |
| Invoices          | Create | ✅     | ✅     | ❌      | ❌         | ✅            | ✅          |
| Invoices          | Update | ✅     | ✅     | ❌      | ❌         | ❌            | ✅          |
| Payments          | Read   | ✅     | ✅     | ❌      | ❌         | ✅            | ✅          |
| Payments          | Create | ✅     | ✅     | ❌      | ❌         | ✅            | ✅          |
| Payments          | Refund | ✅     | ✅     | ❌      | ❌         | ❌            | ✅          |
| Documents         | Read   | ✅     | ✅     | ✅      | ✅         | ❌            | ❌          |
| Documents         | Upload | ✅     | ✅     | ✅      | ✅         | ✅            | ❌          |
| Messages          | Read   | ✅     | ✅     | ✅ (b)  | ❌         | ✅            | ❌          |
| Messages          | Send   | ✅     | ✅     | ✅      | ❌         | ✅            | ❌          |
| Segmentation      | Read   | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Segmentation      | Write  | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Reports           | Read   | ✅     | ✅     | ✅ (b)  | ❌         | ❌            | ✅ (c)      |
| Audit Logs        | Read   | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |

**Notes:**
- (a) = Own records only (their own appointments/encounters)
- (b) = Limited view (summary only, not detailed financial data)
- (c) = Financial reports only
- (d) = *v1.10*: in-progress encounters of the user's branch, symptoms and signs only (§9 rule 14)
- (e) = *v1.15*: the intake of in-progress encounters of the user's branch (§9 rule 18)
- (f) = *v1.15*: through the appointment only — the holder has no Encounters Read (§9 rule 18)
- *v1.15*: Encounters *Record intake* writes a visit intake; on an appointment it also needs Appointments Read, in
  an encounter it also needs Encounters Read. Reading an intake on an appointment needs Appointments Read plus
  either *Record intake* or Encounters Read. Follow-ups *Read* opens the follow-up list only and gives no access to
  encounters (§9 rule 19). Existing organisations' system roles receive the default grants of the two new rows
  once, on upgrade; custom roles receive neither.
- *v1.12*: Perio Chart — listing, viewing and comparing exams need Read; starting, saving teeth, completing and deleting drafts need Write; reopening a completed exam needs Reopen. Existing organisations' system roles receive the defaults once, on upgrade.
- *v1.10*: Encounters *Record findings* writes symptom and sign findings; diagnosis and chronic-condition findings
  still need Encounters Update. The catalogue search needs Clinical Catalog Read; adding, editing, deactivating and
  reactivating entries need Clinical Catalog Write. *Add to chart* uses Dental Chart Write (§10 rule 13). Existing
  organisations' system roles receive the default grants of the new rows once, on upgrade.
- *v1.6*: `/users/me/preferences` is self-service — every signed-in user reads and changes their own preferences
  only (§6 rule 9); it is not a Users grant.
- *v1.3*: for Treatment Plans, the Receptionist's (b) is a full read — no plan fields are hidden (§11 rule 16).
- *v1.7*: the new routes use existing grants — hours copy and holiday range/copy need Branch Write; next available
  needs Appointments Read (as slots); booking from a waitlist entry needs Appointments Create plus the Update needed
  to change that entry; dragging reschedules through the existing reschedule (Appointments Update, (a) own for
  doctors); bulk tooth status needs Dental Chart Write; per-tooth document counts need Documents Read; copying a
  role's permissions needs Roles Write; the password-reset session needs no grant (public route, §6 rule 10).
- *v1.4*: Documents — uploading needs Upload; listing, viewing and downloading need Read; editing metadata needs Read **and** Upload; archiving and restoring additionally need the caller to be the uploader or an Owner/Admin; private documents are visible only to providers and Owners/Admins (§16 rules 8–10).

---

## 21. Edge Cases & Business Rules

### Patient

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Duplicate patient registration | Warn on matching (phone + name), allow override |
| 2 | Patient with outstanding balance tries to book | Allow booking, show warning |
| 3 | Patient has allergies/chronic conditions | Display prominent alert on all clinical screens |
| 4 | Patient requests data deletion | Soft-delete only; medical records retained for legal compliance |
| 5 | Minor patient (< 18) | Emergency contact is mandatory |

### Appointment

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Double-booking same provider | Block by default, Admin can override |
| 2 | Booking on a holiday | Block — holidays override working hours |
| 3 | Booking outside working hours | Block |
| 4 | Patient no-shows 3+ times | Flag patient, show warning to receptionist |
| 5 | Provider calls in sick (day-of) | Bulk reschedule option for all their appointments |
| 6 | Walk-in patient (no appointment) | Allow creating encounter without appointment |
| 7 | Appointment in the past | Prevent new bookings in the past |
| 8 | Concurrent edit conflict | Optimistic locking via `updated_at` versioning |

### Encounter

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Encounter without appointment | Allowed (walk-in) |
| 2 | Edit completed encounter | Only Admin can reopen; all changes audited |
| 3 | Multiple encounters same day | Allowed (e.g., morning visit + emergency afternoon) |
| 4 | Provider leaves mid-encounter | Allow reassigning provider on an open encounter |

### Dental Chart (*v1.9*)

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | *Pick on chart* for a user without `dental_chart:read` (e.g. a receptionist filing an X-ray) | Plain dentition; no chart data is read |
| 2 | *Pick on chart* for a patient without a chart | Plain dentition (adult/child by §10 rule 2); no chart is created |
| 3 | Tooth status `implant` without a recorded implant procedure | Drawn as an implant (status decides) |
| 4 | Retained root with crown work recorded on the same tooth | Both drawn, so the inconsistency is visible |
| 5 | Unknown `chart_style` value | Basic style |

### Clinical Findings (*v1.10*)

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Catalogue entry edited or deactivated after use | Recorded findings keep their code and names (snapshot) |
| 2 | Chronic condition already on the patient | Not added again (case-insensitive match on either name or the combined form) |
| 3 | Chronic-condition finding removed | The patient's list is unchanged; removing it there is a patient edit |
| 4 | Seeded code reused by a clinic entry | Refused (code unique per organisation and code system) |
| 5 | *Add to chart* with teeth missing from the chart | Nothing recorded; the missing teeth are named |
| 6 | Assistant opens a completed or cancelled encounter | Not found (outside their reach) |
| 7 | Assistant adds a diagnosis or chronic condition | Refused (needs Encounters Update) |

### Periodontal Charting (*v1.12*)

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Patient without a dental chart | All 32 permanent teeth present; nothing skipped; no chart created |
| 2 | Missing tooth on the chart that is actually present | User un-skips it |
| 3 | Furcation on a tooth or entrance without one | Refused |
| 4 | Value out of range (depth 0–15, margin −5…+10, grades 0–3) | Refused; shown on the site |
| 5 | Partly measured exam completed | Allowed; the summary counts measured sites only |
| 6 | Delete a completed or reopened exam | Refused |
| 7 | Encounter link to another patient's or a cancelled encounter | Refused |
| 8 | Compare with an exam that skipped a tooth | No change shown for that tooth |

### Front-Desk Intake (*v1.15*)

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Second save for the same appointment or encounter | Replaces the values; audited with before and after |
| 2 | Value out of range, or diastolic not lower than systolic | Whole save refused; the field and its range are named |
| 3 | No value and no note | Refused |
| 4 | Appointment cancelled or no-show after an intake was recorded | Intake kept; not shown on any other appointment or encounter |
| 5 | Appointment rescheduled | The intake stays with the original appointment |
| 6 | Encounter cancelled and started again from the same appointment | The new encounter shows the appointment's intake |
| 7 | Encounter started without an appointment | Intake recorded in the encounter |
| 8 | Correction from the appointment while the encounter is in progress | Allowed; the encounter shows the new values |
| 9 | Intake on a completed or cancelled encounter, or a completed appointment | Read-only |
| 10 | Weight or height missing | Body-mass index shown as not enough data |
| 11 | Appointment reader with neither *Record intake* nor Encounters Read | Sees the appointment without the intake |
| 12 | Follow-up nobody booked for over 12 months | Left out by default; listed with *Older* |
| 13 | Follow-up requested without a date | Listed last, as no date |
| 14 | Follow-up date already passed when booking from the list | The booking opens on today |

### Treatment Plan

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Price change after plan accepted | Accepted plan prices are locked; new plan for new prices |
| 2 | Patient wants to modify accepted plan | Create amended version, link to original |
| 3 | Procedure completed outside of plan | Allow standalone procedures |
| 4 | Plan partially completed, patient stops | Plan stays "In Progress"; can be cancelled |

### Billing

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Overpayment | System should not allow payment > balance |
| 2 | Refund exceeds paid amount | Block |
| 3 | Invoice with zero total | Allowed (free consultation / follow-up) |
| 4 | Discount > item price | Block (discount cannot exceed item total) |
| 5 | Invoice issued, then procedure cancelled | Create credit note or adjust invoice (if draft) |
| 6 | Multiple invoices for same treatment plan | Allowed (e.g., per-phase invoicing) |

### Communication

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Patient opted out of WhatsApp | Skip WhatsApp, fall back to SMS or skip |
| 2 | Invalid phone number | Mark message as failed, log error |
| 3 | WhatsApp API rate limit | Queue with exponential backoff |
| 4 | Duplicate reminder (edge in scheduler) | Deduplicate by (patient_id + template_type + date) |

---

## 22. Acceptance Criteria (MVP)

### Critical Path Test Scenario

The following end-to-end workflow must work without errors:

```
1. Admin creates Organization + Branch + Rooms + Working Hours
2. Admin creates Users (Doctor, Receptionist)
3. Admin sets up Service Catalog (dental services)
4. Receptionist registers a new Patient
5. Receptionist books an Appointment for the Patient
6. System sends WhatsApp confirmation (or logs it)
7. System sends WhatsApp reminder 24h before
8. Patient arrives -> Receptionist checks them in
9. Doctor opens the encounter
10. Doctor records chief complaint, examination notes
11. Doctor adds diagnosis
12. Doctor views/updates dental chart
13. Doctor creates/updates treatment plan
14. Doctor performs procedures (linked to treatment plan)
15. Doctor attaches X-ray document
16. Doctor completes encounter
17. Doctor sets follow-up appointment
18. Receptionist creates invoice from encounter/treatment plan
19. Patient makes partial payment
20. System shows outstanding balance on patient profile
21. System sends payment reminder
22. Owner views daily dashboard with accurate metrics
23. Admin views audit log showing all actions
```

### Module-Level Acceptance Criteria

| Module             | Criteria                                              |
| ------------------ | ----------------------------------------------------- |
| Organization       | Can create org + branch + rooms + hours + holidays     |
| Users & Auth       | Can login, logout, RBAC enforced, password reset       |
| Patients           | CRUD, search, timeline view, duplicate detection       |
| Appointments       | Book, confirm, check-in, complete, cancel, no-show, calendar views |
| Encounters         | Create, add notes/diagnoses/procedures, complete       |
| Dental             | View/update dental chart, tooth conditions, procedures |
| Treatment Plans    | Create phases, plan procedures, track completion       |
| Billing            | Create invoices, record payments, track balances       |
| Communication      | Send messages, automated reminders (at least queued)   |
| Segmentation       | Filter patients, save segments, export                 |
| Reports            | Daily dashboard, revenue/appointment/patient reports   |
| Documents          | Upload, view, download, categorize                     |
| Audit              | All write operations logged, viewable by admin         |

---

## 23. Out of Scope (Post-MVP)

### Explicitly Excluded

| Category                | Features                                           |
| ----------------------- | -------------------------------------------------- |
| Hospital Management     | Beds, admission, discharge, OR, ICU, nursing       |
| External Integrations   | Pharmacy, laboratory, radiology, insurance, national health |
| Advanced Business       | Advanced accounting, procurement, HR, payroll, ERP |
| Advanced Marketing      | Automation engine, funnels, omnichannel, AI marketing, loyalty, referrals |
| Advanced Technology     | Patient mobile app, doctor mobile app, AI diagnosis, telemedicine, voice docs, BI |
| Complex Inventory       | Full inventory/procurement management              |
| Advanced Periodontics  | *v1.12*: plaque and gingival indices, keratinised gingiva, 2017 AAP/EFP staging and grading, peri-implant indices (periodontal charting itself is in scope, §10) |

### Architecture Must Not Block

Even though these are excluded from MVP, the architecture must support future addition of:

- Multi-branch operations (data is already branch-scoped)
- Additional specialty modules (clinical engine is specialty-agnostic)
- External integrations (Integration Layer is planned)
- Mobile applications (API is already RESTful and mobile-ready)
- Advanced reporting/BI (data model is comprehensive)
- Multi-tenancy / SaaS (organization_id scoping is already in place)

---

## 24. Phased Execution Plan

### Phase 0 — Product & Domain Design (Current Phase)

| Deliverable                    | Status       |
| ------------------------------ | ------------ |
| MVP Specification (this doc)   | Complete     |
| Domain Model & Entities        | Complete     |
| Entity Relationships           | Complete     |
| Permission Model               | Complete     |
| Workflows & State Machines     | Complete     |
| Business Rules & Edge Cases    | Complete     |
| Acceptance Criteria            | Complete     |
| Database Schema Design (DDL)   | Next Step    |
| API Contract (OpenAPI Spec)    | Next Step    |

---

### Phase 1 — Foundation (Estimated: 2-3 weeks)

**Goal:** Project setup, authentication, organization management.

| Task                                    | Priority |
| --------------------------------------- | -------- |
| Initialize monorepo (server + client)   | P0       |
| PostgreSQL schema + migrations (core)   | P0       |
| Redis connection + configuration        | P0       |
| Express app scaffolding + middleware     | P0       |
| Authentication (JWT + refresh tokens)   | P0       |
| Organization & Branch CRUD              | P0       |
| Users & Roles CRUD                      | P0       |
| Permission middleware (RBAC)            | P0       |
| Audit log middleware                    | P0       |
| Error handling & validation framework   | P0       |
| React app scaffolding                   | P0       |
| Login / Auth pages                      | P0       |
| Admin — Organization settings           | P1       |
| Admin — User management UI              | P1       |
| Admin — Rooms, Working Hours, Holidays  | P1       |

---

### Phase 2 — Patient & Scheduling (Estimated: 2-3 weeks)

**Goal:** Patient management and appointment booking.

| Task                                    | Priority |
| --------------------------------------- | -------- |
| Patient CRUD + Search                   | P0       |
| Patient registration page               | P0       |
| Patient profile page + timeline         | P0       |
| Appointment CRUD                        | P0       |
| Appointment state machine               | P0       |
| Calendar views (daily/weekly)           | P0       |
| Available slots calculation             | P0       |
| Conflict detection (provider + room)    | P0       |
| Check-in flow                           | P0       |
| Waitlist (basic)                        | P1       |
| Duplicate patient detection             | P1       |

---

### Phase 3 — Clinical (Estimated: 3-4 weeks)

**Goal:** Encounter management, dental chart, treatment plans.

| Task                                    | Priority |
| --------------------------------------- | -------- |
| Encounter CRUD                          | P0       |
| Diagnosis management                    | P0       |
| Procedure management                    | P0       |
| Dental Chart backend                    | P0       |
| Dental Chart UI (Odontogram)            | P0       |
| Tooth conditions & procedures           | P0       |
| Treatment Plan CRUD                     | P0       |
| Treatment phases & planned procedures   | P0       |
| Treatment plan state machine            | P0       |
| Link procedures to planned procedures   | P0       |
| Document upload                         | P0       |
| Clinical encounter UI                   | P0       |
| Follow-up scheduling                    | P1       |
| Dental chart Advanced style + *Pick on chart* (*v1.9*, feature 016) | P1 |
| Clinical findings catalogue + finding kinds (*v1.10*, feature 017) | P1 |
| Guided visit — steps, inline chart, summary (*v1.11*, feature 018) | P1 |
| Periodontal charting — exams, graph, compare (*v1.12*, feature 019) | P1 |

---

### Phase 4 — Finance (Estimated: 2 weeks)

**Goal:** Complete billing and payment flow.

| Task                                    | Priority |
| --------------------------------------- | -------- |
| Service catalog CRUD                    | P0       |
| Service categories                      | P0       |
| Invoice generation                      | P0       |
| Invoice items management                | P0       |
| Invoice state machine                   | P0       |
| Payment recording                       | P0       |
| Partial payments                        | P0       |
| Patient balance tracking                | P0       |
| Refund processing                       | P0       |
| Invoice to Treatment Plan linking       | P0       |
| Billing UI pages                        | P0       |
| Patient financial summary               | P1       |

---

### Phase 5 — Communication & Reports (Estimated: 2-3 weeks)

**Goal:** Messaging, notifications, reporting dashboard.

| Task                                    | Priority |
| --------------------------------------- | -------- |
| Message templates CRUD                  | P0       |
| Message sending (manual)               | P0       |
| Patient communication history           | P0       |
| WhatsApp integration (basic)            | P0       |
| Background job processor (Bull)         | P0       |
| Automated appointment reminders         | P0       |
| System notifications                    | P0       |
| Marketing consent management            | P0       |
| Patient segmentation engine             | P1       |
| Daily dashboard                         | P0       |
| Revenue reports                         | P0       |
| Appointment reports                     | P0       |
| Patient reports                         | P1       |

---

### Phase 6 — Polish & Pilot (Estimated: 2 weeks)

**Goal:** End-to-end testing, bug fixes, real-world readiness.

| Task                                    | Priority |
| --------------------------------------- | -------- |
| End-to-end workflow testing             | P0       |
| Performance optimization                | P0       |
| Redis caching implementation            | P0       |
| Security audit (auth, RBAC, injection)  | P0       |
| UI/UX polish                            | P0       |
| Error handling & edge cases             | P0       |
| Data seeding for demo                   | P1       |
| User documentation / guide              | P1       |
| Deployment configuration               | P1       |
| Real clinic pilot test                  | P0       |

---

### Total Estimated Timeline

| Phase   | Description              | Duration   |
| ------- | ------------------------ | ---------- |
| Phase 0 | Product & Domain Design  | 1 week     |
| Phase 1 | Foundation               | 2-3 weeks  |
| Phase 2 | Patient & Scheduling     | 2-3 weeks  |
| Phase 3 | Clinical                 | 3-4 weeks  |
| Phase 4 | Finance                  | 2 weeks    |
| Phase 5 | Communication & Reports  | 2-3 weeks  |
| Phase 6 | Polish & Pilot           | 2 weeks    |
| **Total** |                        | **14-18 weeks** |

---

## Appendix A — Naming Conventions

| Element           | Convention                   | Example                    |
| ----------------- | ---------------------------- | -------------------------- |
| Database tables   | snake_case, plural           | `patients`, `audit_logs`   |
| Database columns  | snake_case                   | `first_name`, `created_at` |
| API endpoints     | kebab-case, plural nouns     | `/treatment-plans`         |
| JS variables      | camelCase                    | `firstName`, `createdAt`   |
| JS files          | kebab-case                   | `patient.service.js`       |
| React components  | PascalCase                   | `PatientProfile.jsx`       |
| Constants/Enums   | UPPER_SNAKE_CASE             | `APPOINTMENT_STATUS`       |
| Environment vars  | UPPER_SNAKE_CASE, prefixed   | `DB_HOST`, `REDIS_URL`     |

## Appendix B — Environment Variables

```env
# Server
NODE_ENV=development
PORT=5000
API_VERSION=v1

# Database
DB_HOST=localhost
DB_PORT=5432
DB_NAME=clinic_system
DB_USER=postgres
DB_PASSWORD=

# Redis
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_PASSWORD=

# JWT
JWT_SECRET=
JWT_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=7d

# File Upload
UPLOAD_DIR=./uploads
MAX_FILE_SIZE=20971520

# WhatsApp Business API
WHATSAPP_API_URL=
WHATSAPP_API_TOKEN=
WHATSAPP_PHONE_NUMBER_ID=

# SMS Gateway
SMS_API_URL=
SMS_API_KEY=

# Email (SMTP)
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASSWORD=
EMAIL_FROM=

# Logging
LOG_LEVEL=info
```

---

> **Next Steps:**
> 1. Review and approve this specification.
> 2. Create the detailed Database Schema (DDL / Prisma schema).
> 3. Create the OpenAPI specification for the API contract.
> 4. Begin Phase 1 implementation.
