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
- [ ] Database Schema Design (DDL/Prisma)
- [ ] API Contract (OpenAPI Spec)
- [x] Project Rules & Workflow definition

## Phase 1 — Foundation (Estimated: 2-3 weeks)
- [x] Initialize monorepo (server + client)
- [ ] PostgreSQL schema + migrations (core)
- [ ] Redis connection + configuration
- [ ] Express app scaffolding + middleware
- [ ] Authentication (JWT + refresh tokens)
- [ ] Organization & Branch CRUD
- [ ] Users & Roles CRUD
- [ ] Permission middleware (RBAC)
- [ ] Audit log middleware
- [ ] Error handling & validation framework
- [ ] React app scaffolding
- [ ] Login / Auth pages
- [ ] Admin — Organization settings
- [ ] Admin — User management UI
- [ ] Admin — Rooms, Working Hours, Holidays

## Phase 2 — Patient & Scheduling (Estimated: 2-3 weeks)
- [ ] Patient CRUD + Search
- [ ] Patient registration page
- [ ] Patient profile page + timeline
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
