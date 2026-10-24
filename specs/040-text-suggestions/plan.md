# Implementation Plan: Text Suggestions for Long Text Fields

**Branch**: `040-text-suggestions` | **Date**: 2026-10-23 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `specs/040-text-suggestions/spec.md`

## Summary

One new clinic table `text_suggestions` (forced row-level security), one server module `text-suggestion` (list, manage,
create, update, soft delete, insert-only starter seed), one permission resource `text_suggestions` (read: every system
role; write: Owner, Admin) in the essential `core.encounters` module, and on the client a `SuggestedTextarea` wrapper
(kit Textarea + *Suggestions* button on the label row) wired into every long free-text field, a `SuggestionsDialog`
and the admin page `/admin/text-suggestions`. MVP spec amendment **v1.36** §3 *Text Suggestions Amendment* S1–S10 and
§20 rows.

## Technical Context

**Language/Version**: TypeScript 5 (Node 24 server; React 19 + Vite client)
**Primary Dependencies**: existing only (Express, Prisma, express-validator; React, i18next, lucide-react, the kit)
**Storage**: PostgreSQL — one table, two enums, one migration with a permission data step
**Testing**: Jest + Supertest on the session's own test database (`clinic_system_040_test`, Redis index 11); Vitest + RTL
**Target Platform**: API container; clinic app
**Performance Goals**: list for one context < 50 ms (one indexed query, ≤ 500 rows); the dialog filters locally
**Constraints**: kit components only; token utilities only; every string EN/AR; `packages/ui` change additive only
(an optional label-row slot); no new package; client bundle within budget (admin page lazy)
**Scale/Scope**: 1 migration, 1 server module (7 files + seed), ~35 wired fields in ~30 client files, 1 page, 1 dialog

## Decisions (choices the brief left open)

| # | Decision | Why |
|---|---|---|
| D1 | `seed_key` column (unique per organisation, nullable) and `search_text` (folded, never returned) added to the brief's columns | insert-only seeding needs a stable key (clinical-catalog / message-template pattern); folded search like the catalogue |
| D2 | Module `core.encounters` (essential) owns `text_suggestions` | essential = never plan-gated (FR-010); the clinic's other writing aid (`clinical_catalog`) lives there; no module count change |
| D3 | Personal writes guarded by `text_suggestions:read` at the route; the service requires `:write` for clinic-wide rows and the owner for personal ones (another user's row → 404) | the brief's "no extra grant"; every route still sits behind a §20 pair (AGENTS §5) |
| D4 | Kit change: `FormField` gains an optional `action` slot on the label row, `Textarea` passes `labelAction` to it | the button belongs beside the label with a real `<label for>`; additive, no change when unused |
| D5 | `SuggestedTextarea` takes `onValueChange(text)` instead of `onChange(event)` | inserts set the whole text; no synthetic events or type assertions |
| D6 | The dialog renders through a portal to `document.body` | it opens from fields inside other dialogs' `<form>`s — Enter in its search box must never submit them |
| D7 | Booking *Chief complaint* uses `chief_complaint`; booking and waitlist notes use `appointment_notes` | the same kind of sentence as the visit's complaint (it carries into the visit) |
| D8 | New context `billing_notes` (invoice/payment notes, refund, credit-note, cancel and no-charge reasons); no `patient_notes` | the brief asks every multi-line field to map to a context; the patient record has no free-text field today |
| D9 | Personal cap 200 per user (409 `errors.text_suggestion_limit`) | bounded growth of a self-service table |
| D10 | Admin reorder = *Move up / Move down* swapping `sort_order` through two `PUT`s | "reorder simply"; no new endpoint |
| D11 | The client loads a context's list once per dialog opening and filters locally with `foldSearchText` | instant search; the server `q` is the same rule for other callers |

## Field → context mapping (FR-001)

| Screen / component | Field | Context |
|---|---|---|
| `pages/Encounter.tsx` | Chief complaint | `chief_complaint` |
| `pages/Encounter.tsx` | Clinical notes | `clinical_notes` |
| `pages/Encounter.tsx` | Examination notes | `examination_notes` |
| `pages/Encounter.tsx` | Cancel visit — reason | `cancellation_reason` |
| `components/encounters/FollowUpCard.tsx` | Follow-up notes | `follow_up_notes` |
| `components/encounters/ProcedureDialog.tsx` | Description, Notes | `procedure_notes` |
| `components/encounters/FindingDialog.tsx` | Description | `examination_notes` |
| `components/encounters/FindingDialog.tsx` | Notes | `clinical_notes` |
| `components/dental/ConditionDialog.tsx` | Description | `examination_notes` |
| `components/dental/ToothPanel.tsx` | Tooth notes | `examination_notes` |
| `components/dental/ChartSettingsDialog.tsx` | Chart notes | `clinical_notes` |
| `components/treatment-plans/PlanFormDialog.tsx` | Description, Notes | `plan_notes` |
| `components/treatment-plans/PhaseDialog.tsx` | Description | `plan_notes` |
| `components/treatment-plans/PlannedProcedureDialog.tsx` | Notes | `plan_notes` |
| `components/treatment-plans/PlanTeethDialog.tsx` | Notes | `plan_notes` |
| `components/treatment-plans/AcceptPlanDialog.tsx` | Acknowledgment note | `plan_notes` |
| `components/treatment-plans/CancelPlanDialog.tsx` | Reason | `cancellation_reason` |
| `components/intake/IntakeDialog.tsx` | Notes | `intake_note` |
| `components/appointments/BookAppointmentDialog.tsx` | Chief complaint | `chief_complaint` |
| `components/appointments/BookAppointmentDialog.tsx` | Notes | `appointment_notes` |
| `components/appointments/WaitlistEntryDialog.tsx` | Notes | `appointment_notes` |
| `components/appointments/AppointmentDialog.tsx` | Cancellation reason | `cancellation_reason` |
| `components/appointments/RescheduleConfirmDialog.tsx` | Reason | `cancellation_reason` |
| `pages/PerioExam.tsx` | Exam notes | `perio_notes` |
| `components/perio/PerioAssessmentCard.tsx` | Override reason | `perio_notes` |
| `components/perio/MicrobiologyDialog.tsx` | Notes | `perio_notes` |
| `components/derm/LesionDialog.tsx` | Note | `derm_notes` |
| `components/derm/ObservationDialog.tsx` | Dermoscopy, Note | `derm_notes` |
| `components/derm/BiopsyDialogs.tsx` | Diagnosis text | `derm_notes` |
| `components/derm/BiopsyDialogs.tsx` | Cancel reason | `cancellation_reason` |
| `components/documents/DocumentUploadDialog.tsx`, `DocumentEditDialog.tsx` | Description | `document_notes` |
| `components/messages/SendMessageDialog.tsx` | Custom text, Message body | `message_text` |
| `components/billing/PaymentDialog.tsx` | Notes | `billing_notes` |
| `components/billing/RefundDialog.tsx`, `CreditNoteDialog.tsx` | Reason | `billing_notes` |
| `components/billing/NoChargeDialog.tsx` | Note | `billing_notes` |
| `pages/Invoice.tsx` | Notes, Cancel reason | `billing_notes` |

**Skipped** (not repeated free text): `MessageTemplateDialog` body (the template *is* the reusable text, with
placeholders), `CampaignDialog` body / offer (marketing copy written once per campaign and language), `AdminServices`
description (catalogue data), `SegmentBuilder` description (a segment's label), `DataRequests` notes / reasons (rare
compliance register), the periodontal grid's per-tooth note (`PerioEntryGrid`: a quick popover that closes on any press
outside it, so a dialog over it would close it — the exam's own *Notes* carry suggestions), the admin page's own text
field, `pages/dev/Gallery.tsx`.

## Constitution Check

| Principle | Status |
|---|---|
| Spec-driven (spec, plan, tasks; MVP spec v1.36 §3 before code) | ✅ |
| Bilingual (every string EN/AR; the dialog and page right to left; suggestions in both languages) | ✅ |
| Design system (kit components only; the kit gains an additive label-row slot with its test) | ✅ |
| API envelope (`utils/response.ts`) | ✅ |
| Layering (validator on every write; Prisma only in `text-suggestion.repository.ts`) | ✅ |
| Security / RBAC (§20 rows; personal rows by owner in the service; matrix + auth-matrix rows) | ✅ |
| Audit (registry entry, soft delete with before-snapshot) | ✅ |
| Tenancy (organisation in every look-up; forced RLS; tenant-tables DELETE + exported; two-clinic tests) | ✅ |
| Migrations (one recorded migration, additive; idempotent permission data step; seed never in a migration) | ✅ |
| Tests first-class (server module, migration replay, rbac/architecture; client dialog, wiring, page, locales) | ✅ |

## Project Structure

```text
server/prisma/schema.prisma                         + enums TextSuggestionContext, TextSuggestionLanguage; model TextSuggestion
server/prisma/migrations/20261023140000_text_suggestions/migration.sql
                                                    table, indexes, FKs, RLS; DATA STEP: text_suggestions read/write + grants
server/src/config/{permissions,modules}.ts          rows; core.encounters += text_suggestions
server/src/config/locales/{en,ar}/translation.json  errors.text_suggestion_*, messages.text_suggestion_*, field names
server/src/shared/tenant-tables.ts                  TextSuggestion in DELETE (exported)
server/src/modules/text-suggestion/                 constants, seed, repository, service, validator, controller, routes
server/src/app.ts                                   mount /api/v1/text-suggestions
server/src/modules/audit/audit.registry.ts          text-suggestions (softDelete)
server/src/modules/{organization,platform-tenant,permission}/*.service.ts, scripts/seed.ts   seed calls
server/tests/text-suggestions/*.test.ts             crud, list/search, seed, isolation; rbac/matrix, auth-matrix, migrations

packages/ui/src/{FormField,Textarea}.tsx            optional `action` / `labelAction` (+ kit test)
client/src/api/text-suggestions.ts                  helpers + types + TEXT_SUGGESTION_CONTEXTS mirror
client/src/components/text-suggestions/             insertText.ts, SuggestedTextarea, SuggestionsButton, SuggestionsDialog
client/src/pages/AdminTextSuggestions.tsx           admin page (lazy route, nav item, help topic)
client/public/locales/{en,ar}/{translation,help}.json
client/src/test/components/text-suggestions/*, test/pages/AdminTextSuggestions.test.tsx
```

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| Kit `FormField.action` slot | the button must sit on the label row with the field's real label | rendering a second label in the client duplicates kit styling and loses `required` / hint wiring |
| Portal for the dialog | fields live inside other dialogs' forms | a nested `<form>` is invalid HTML; Enter handlers on every input are easy to miss |
