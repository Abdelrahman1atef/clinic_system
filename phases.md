# Clinic Management System - Project Phases

This document tracks the progress of the Clinic Management System project based on the MVP Specification v1.

## Phase 0 — Product & Domain Design
- [x] MVP Specification
- [x] Domain Model & Entities
- [x] Entity Relationships
- [x] Permission Model
- [x] Workflows & State Machines
- [x] Business Rules & Edge Cases
- [x] Acceptance Criteria
- [ ] Database Schema Design (DDL/Prisma) — partial: core models only, many entities missing
- [ ] API Contract (OpenAPI Spec)
- [x] Project Rules & Workflow definition

## Phase 1 — Foundation (Estimated: 2-3 weeks)
- [x] Initialize monorepo (server + client)
- [x] PostgreSQL schema + migrations (core) — ⚠️ using `db push`, no versioned migrations
- [x] Redis connection — ⚠️ connection only, not used for sessions/cache/queue yet
- [x] Express app scaffolding + middleware
- [x] Organization & Branch CRUD
- [x] Users & Roles CRUD — ⚠️ User-Role relation not in DB schema yet
- [x] Authentication logic (JWT) — ⚠️ access token only, no refresh token / Redis storage
- [ ] Permission middleware (RBAC) — stub only, not enforcing roles
- [ ] Audit log middleware — stub only, console.log, no persistence
- [x] Error handling & validation framework — ⚠️ only auth & patient have validators
- [x] React app scaffolding
- [x] UI layout & routing skeleton
- [x] Login / Auth pages
- [x] Admin — Organization settings
- [x] Admin — User management UI
- [ ] Admin — Rooms, Working Hours, Holidays — NOT IMPLEMENTED
- [x] Localization infrastructure (i18n) — frontend & backend
- [x] Design system components (Input, Button)
- [x] Standardized API response wrapper
- [x] Error Boundary + global error guards

## Phase 2 — Patient & Scheduling (Estimated: 2-3 weeks)
- [x] Patient CRUD + Search
- [x] Patient registration page
- [x] Patient profile page — ⚠️ skeleton only, no real timeline
- [ ] Appointment CRUD
- [ ] Appointment state machine
- [ ] Calendar views (daily/weekly)
- [ ] Available slots calculation
- [ ] Conflict detection (provider + room)
- [ ] Check-in flow
- [ ] Waitlist (basic)
- [ ] Duplicate patient detection

## Phase 3 — Clinical (Estimated: 3-4 weeks)
- [ ] Encounter CRUD
- [ ] Diagnosis management
- [ ] Procedure management
- [ ] Dental Chart backend
- [ ] Dental Chart UI (Odontogram)
- [ ] Tooth conditions & procedures
- [ ] Treatment Plan CRUD
- [ ] Treatment phases & planned procedures
- [ ] Treatment plan state machine
- [ ] Link procedures to planned procedures
- [ ] Document upload
- [ ] Clinical encounter UI
- [ ] Follow-up scheduling

## Phase 4 — Finance (Estimated: 2 weeks)
- [ ] Service catalog CRUD
- [ ] Service categories
- [ ] Invoice generation
- [ ] Invoice items management
- [ ] Invoice state machine
- [ ] Payment recording
- [ ] Partial payments
- [ ] Patient balance tracking
- [ ] Refund processing
- [ ] Invoice to Treatment Plan linking
- [ ] Billing UI pages
- [ ] Patient financial summary

## Phase 5 — Communication & Reports (Estimated: 2-3 weeks)
- [ ] Message templates CRUD
- [ ] Message sending (manual)
- [ ] Patient communication history
- [ ] WhatsApp integration (basic)
- [ ] Background job processor (Bull)
- [ ] Automated appointment reminders
- [ ] System notifications
- [ ] Marketing consent management
- [ ] Patient segmentation engine
- [ ] Daily dashboard
- [ ] Revenue reports
- [ ] Appointment reports
- [ ] Patient reports

## Phase 6 — Polish & Pilot (Estimated: 2 weeks)
- [ ] End-to-end workflow testing
- [ ] Performance optimization
- [ ] Redis caching implementation
- [ ] Security audit (auth, RBAC, injection)
- [ ] UI/UX polish
- [ ] Error handling & edge cases
- [ ] Data seeding for demo
- [ ] User documentation / guide
- [ ] Deployment configuration
- [ ] Real clinic pilot test
