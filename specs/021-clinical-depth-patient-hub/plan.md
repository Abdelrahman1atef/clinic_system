# Implementation Plan: Clinical Depth and Patient Hub

**Branch**: `021-clinical-depth-patient-hub` | **Date**: 2026-10-01 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/021-clinical-depth-patient-hub/spec.md`, clarified 2026-10-01: hub
tabs (one at a time), voice dictation gated by an Owner organisation setting, identified exports Owner/Admin only
(doctors anonymised, own patients), risk factors stored per assessment, the *Today* board as home page; session 2
(the owner's clinic-workspace notes): Part F folded into 021, coverage recorded now, dark mode later, follow-up
window per clinic. It builds on 016–019 and on **020** (front-desk intake, spec only — implemented first). Branch
chain: `master → 020 → 021`.

## Summary

One owner-sized feature in six parts, implemented story by story (P1 → P3):

- **Part C — Patient hub** (US1–US2): `PatientHub` page with a pinned header and kit `Tabs`; a permission-aware
  summary endpoint built from registered sources; cursor-paged timeline; per-tooth history drawer.
- **Part D — Cycle** (US3–US4): appointment ↔ visit links, *cancelled visit → Checked-in*, open-visit guard on
  *Complete*, walk-in appointment for doctor walk-ins, rebooking past appointments, the *Today* board (home page),
  patient strip on every clinical page, follow-up after completion, *Next steps*.
- **Part F — Clinic workspace** (US16–US21): the clinic dashboard (user card, live statistics, patient search,
  waiting list with refresh title and visit-category colours) as home; the control bar (logo, bell with derived
  alerts, waiting-list panel, collapsible menu, user menu); the pre-visit panel (patient, visit-and-file and doctor
  cards); patient photo and nationality, staff number, default room and photo; insurance companies and patient
  coverage; the per-clinic follow-up window with the visit category fixed on each encounter and *Treatment
  finished*; search across every identifier with filters.
- **Part A — Dental depth** (US5–US8): condition detail and per-surface caries detail, structured materials, 11 new
  work kinds incl. removable dentures over covered teeth, failed-restoration conditions, peri-implant status, chart
  mobility, orthodontic markers, laterality, contradiction warnings, chart-derived coded suggestions, keyboard/touch,
  filters, presets, written summary, planned-changes list.
- **Part B — Periodontal depth** (US9–US12): index rows (plaque, PI/GI, Mombelli), recession set + Cairo, exam type,
  probing orders and entry modes, row fill/paint, copy from previous, quick recall view, voice dictation, 2018
  staging/grading with risk factors, Ramseier recall interval, stability report, graph fill/overlay, comparison
  classes, history/heatmap/time-lapse, microbiology.
- **Part E — Print, exchange, research** (US13–US15): browser PDFs (`@react-pdf/renderer`) and PNG/SVG, filing as a
  `report` document; FHIR R4 / CSV / Excel / QR export with anonymisation and FHIR import with preview; surface areas
  + 3D (`three`), examiner calibration (ICC, Bland–Altman), change statistics.

The MVP spec was amended to **v1.16** before this plan (commits `e1260f4`, `3c5a027`, `3c3388d`, Part F second pass
`03378aa`; constitution I). Decisions R1–R37 are in [research.md](./research.md); schema in [data-model.md](./data-model.md); contracts in
[contracts/endpoints.md](./contracts/endpoints.md) and [contracts/ui.md](./contracts/ui.md); validation in
[quickstart.md](./quickstart.md).

## Technical Context

- **Language / versions**: server TypeScript 5.9, Express 5, Prisma 5, PostgreSQL 15, Redis 7. Client TypeScript 6,
  React 19, Vite 8, Tailwind 4 tokens, React Router 7 (data router).
- **New dependencies** (client, runtime, all lazy-loaded): `@react-pdf/renderer` ^4.9, `three` ^0.186,
  `qrcode-generator` ^2.0, `write-excel-file` ^4.1 (Complexity Tracking). Server: none.
- **Storage**: four migrations — `hub_cycle`, `chart_depth`, `perio_depth`, `clinical_exchange` — each with its
  permission data step where it adds grants ([data-model.md](./data-model.md)). New tables:
  `finding_suggestion_dismissals`, `insurance_companies`, `patient_coverages` (Part F, in `hub_cycle`),
  `perio_assessments`, `microbiology_samples`, `clinical_imports`. Images (logo, staff and patient photos) reuse
  `shared/storage.ts` + `file-signature.ts` through `shared/images.ts`.
- **Part F rules**: `shared/visit-category.ts` (reference fixture), `shared/coverage.ts` (expiry status),
  `shared/countries.ts` (ISO 3166-1 EN/AR), alert sources registry (`GET /users/me/alerts`).
- **Shared rules (pure, fixture-tested)**: `shared/dental-rules.ts` (+ client mirror `components/dental/rules.ts`),
  `shared/finding-rules.ts`, `shared/perio.ts` extensions (+ mirror `components/perio/metrics.ts`),
  `shared/perio-assessment.ts`, `shared/perio-anatomy.ts`, `shared/perio-research.ts` (server only).
- **Registries (plugin seams, no reverse imports)**: patient summary sources and tooth-history sources (patient
  module, like `registerTimelineSource`); `registerFindingSuggestionSource` and `registerToothReadingSource` in
  `shared/clinical-hooks.ts`; 020's follow-up list source for recall rows.
- **Testing**: Jest + Supertest (`clinic_system_test`, Redis DB 1, one run at a time); Vitest + RTL. Reference
  fixtures shared by server and client; R/scipy reference values for statistics; HL7 FHIR R4 JSON shape checks
  (structure + required elements) in unit tests and the official validator in the manual walk.
- **API surface**: 42 new routes (25 for Parts A–E, 17 for Part F), about 28 changed
  ([contracts/endpoints.md](./contracts/endpoints.md)).
- **Targets**: SC-001 (1 click to a tab, ≤ 2 to a tooth's history), SC-002 (header + overview < 2 s), SC-003
  (receptionist ≤ 3 clicks, doctor 1), SC-004 (cycle consistency 100 %), SC-005 (alerts on every clinical screen),
  SC-008 (perio entry not slower; ≥ 20 % faster with copy), SC-009 (reference cases 100 %), SC-010 (0 identifiers
  in anonymised exports), SC-011 (FHIR R4 valid), SC-012 (reports < 10 s).
- **Constraints**: no raw inputs/buttons (grid cells and row headers are `role="gridcell"` focusables as in 019);
  chart, perio grid and graph always `dir="ltr"`; lazy chunks for research, 3D, PDF, Excel, QR; no data sent to
  third parties except the browser's own speech service when the Owner allows dictation.

## Constitution Check

*Evaluated before Phase 0 and again after Phase 1 design; the result did not change.*

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec §§ cited; entities, endpoints, transitions match the MVP spec | ✅ | Spec cites §5–§10, §16–§21, §23. MVP **v1.16** (commits `e1260f4`, `3c5a027`, `3c3388d`, `03378aa`) defines every new field, enum, entity (`PeriodontalAssessment`, `MicrobiologySample`, `ClinicalImport`, `FindingSuggestionDismissal`, `InsuranceCompany`, `PatientCoverage`), rule (§6 12–13, §7 8–14, §8 14–20, §9 1/17–21, §10 14–22, P10–P24, X1–X6, §16 15), endpoint, §18 transition, §19 index, §20 row and §21 table **before** this plan. v1.15 stays reserved for 020. |
| II | `phases.md` items identified | ✅ | Phase 3 line for 021 added (commit `076ae4f`) referencing the Phase 2/3/6 items it extends. |
| III | Strings in `en` **and** `ar`; API messages via `req.t()` | ✅ | ≈ 600 client and 80 server keys ([contracts/ui.md](./contracts/ui.md) §10), incl. the ISO country list in EN/AR; parity tests; PDFs and voice commands bilingual. |
| IV | No raw form/button tags; primitives in `components/ui/` | ✅ | New kit `Tabs`, `Popover` and a `Modal` sheet variant (gallery + tests) before use. Grids keep 019's `role="grid"` cells (already justified in 019). |
| V | Responses through `utils/response.ts` | ✅ | JSON via `successResponse`/`createdResponse`; export files via `fileResponse`. |
| VI | Layering, validators, migrations, typed enums | ✅ | New modules `microbiology`, `clinical-exchange`, `insurance-company` with the full file set; every new write has a validator; 4 migrations via `prisma migrate dev` + data steps; 22 new enums; JSON columns (`surface_details`, `suggested`, `counts`, `items`) validated at the boundary with fixed key sets. |
| VII | JWT + RBAC per §20; audit | ✅ | 9 new permission pairs (incl. `insurance_companies` read/write); every new route in the §20 replay and auth matrix; registry/service audits for writes; `export` and `print` actions for exports and reports; voice setting under Organization Write (Owner). |
| VIII | UUIDs, timestamps, soft delete, scoping, §19 indexes | ✅ | New tables UUID + timestamps; coverages kept as history, insurance companies deactivated, never deleted; microbiology soft delete; imports never delete; all scoped through patient/encounter → branch → organisation; §19 indexes in the creating migrations. |
| IX | Tests | ✅ | Reference fixtures for every computed rule (SC-009), state-machine tests (appointment encounter-driven move, assessment, import), §21 edge cases each tested, permission replay, client component tests per story, migration grant tests. |
| — | New runtime dependencies justified | ✅ | 4 client libraries, see Complexity Tracking. |

## Project Structure

### Documentation (this feature)

```text
specs/021-clinical-depth-patient-hub/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md
├── contracts/endpoints.md, contracts/ui.md
├── checklists/requirements.md
└── tasks.md                     # /speckit-tasks
```

### Source code (touched)

```text
server/
  prisma/schema.prisma; prisma/migrations/<ts>_{hub_cycle,chart_depth,perio_depth,clinical_exchange}/migration.sql
  src/config/permissions.ts                                   # 9 rows
  src/shared/{images,visit-category,coverage,countries}.ts      # NEW (Part F)
  src/modules/insurance-company/*                             # NEW module (Part F)
  src/modules/patient/patient.coverage.{service,repository,validator}.ts, patient.alerts.ts   # Part F
  src/shared/{dental-rules,finding-rules,perio-assessment,perio-anatomy,perio-research}.ts   # NEW
  src/shared/perio.ts                                         # probingOrder, summary P11, cairo, compare classes
  src/shared/clinical-hooks.ts                                # registerFindingSuggestionSource, registerToothReadingSource
  src/modules/patient/{patient.summary.ts, patient.tooth-history.ts}   # NEW registries + routes
  src/modules/patient/{patient.service,patient.timeline,patient.routes,patient.validator}.ts   # cursor paging
  src/modules/appointment/*                                   # encounter on reads, rebooked_from, complete guard, today, walk-in, encounter-cancel move
  src/modules/encounter/*                                     # walk-in appointment, cancel → checked_in, follow-up route, suggestions, laterality
  src/modules/dental/*                                        # detail/material/kind rules, tooth fields, warnings, sources (summary, history, suggestions)
  src/modules/perio/*                                         # new fields, copy, assessment, history, research routes, sources
  src/modules/microbiology/*                                  # NEW module
  src/modules/clinical-exchange/{routes,controller,service,repository,validator,constants,fhir,csv,anonymise}.ts   # NEW
  src/modules/{treatment-plan,document,encounter}/*.{summary,history}.ts   # source registrations
  src/modules/{user,organization,document,audit}/*            # preferences types, voice setting, report category, registry entries
  src/config/locales/{en,ar}/translation.json
  tests/{hub,cycle,dental-depth,perio-depth,exchange,research,fixtures,rbac,architecture,migrations}/…
client/
  src/components/ui/{Tabs,Popover}.tsx (+ Modal sheet variant, index.ts)
  src/pages/{PatientHub,Today,Dashboard,AdminInsuranceCompanies,PerioResearch,AdminClinicalExport}.tsx; src/pages/{Encounter,PerioExam,PerioCompare,TreatmentPlan,Appointments}.tsx; src/App.tsx
  src/components/patients/{hub/*, PatientStrip, ToothHistoryDrawer, PreVisitPanel, PatientCard, VisitFileBox, CoverageDialog, PatientSearchBox, ImageAvatar}.tsx
  src/components/dashboard/{ClinicDashboard, MyCard, DoctorCard, TodayStats}.tsx; src/layout/{TopHeader, Sidebar, UserMenu, AlertsBell, OrgLogo, QueueDrawerButton}.tsx
  src/components/appointments/{TodayBoard*, AppointmentDialog}.tsx
  src/components/encounters/{NextStepsPanel, FollowUpCard, VisitSummaryCard, findings/*, ProcedureDialog, FindingDialog}.tsx
  src/components/dental/{rules.ts, work.ts, geometry.ts, chartText.ts, useToothActivation.ts, useChartTouch.ts, PresetsMenu, PlannedChanges, ConditionDialog, ToothPanel, ChartLegend, Odontogram, anatomical/{SideTooth,glyphs}}.tsx
  src/components/perio/{metrics.ts, PerioEntryGrid, PerioGraph, PerioOrderDialog, PerioOcclusalOverview, PerioAssessmentCard, PerioHistory, PerioHeatmap, MicrobiologyCard, MicrobiologyDialog, EncounterPerioCard, Perio3DView, dictation/*}.tsx
  src/reports/{ChartReport,PerioReport,VisitReport,StabilityReport,fonts}.tsx   # lazy chunk
  src/utils/svgImage.ts; src/api/{patients,appointments,encounters,dental,perio,microbiology,exchange,reports}.ts
  src/styles/tokens.css                                       # material, heatmap, research colour tokens
  public/locales/{en,ar}/translation.json
  src/test/…                                                  # per story
```

**Structure decision**: three new server modules (`microbiology`, `clinical-exchange`, `insurance-company`); everything else extends the
modules that own the data. Cross-module reads go through registries (summary, tooth history, timeline, suggestions,
tooth readings, follow-ups) so no clinical module imports another in reverse.

## Implementation order (for `/speckit-tasks`)

1. **Setup & foundation**: 020 merged into the branch; kit `Tabs`, `Popover`, `Modal` sheet; preference typing;
   dashboard switch; new tokens; migration `hub_cycle` (incl. Part F tables and fields); registries (summary, tooth history, suggestion and reading hooks);
   locale scaffolding.
2. **P1 — Part C/D**: US1 hub (summary sources, tabs, header, overview, visits, appointments, inline timeline with
   cursor), US2 tooth history, US3 cycle (encounter on reads, cancel → checked-in, complete guard, walk-in, rebook,
   Today board), US4 visit page (strip, perio card, summary rows, follow-up after completion, next
   steps, back links) and strips on perio/plan pages.
3. **P1 — Part F** (right after Part D): US16 dashboard (user/doctor card, stats, search box, waiting list with refresh
   title and category colours), US17 control bar (logo upload, bell + alert sources, queue panel, collapsible menu,
   user menu), US18 pre-visit panel + patient photo/nationality + staff number/room/photo, US19 insurance companies
   + coverage, US20 visit category + *Treatment finished* + booking pre-fill; then **P2** US21 search across every
   identifier (after Part B in the order below if capacity is short).
4. **P1 — Part A**: migration `chart_depth`; `dental-rules.ts` + fixture + mirror; US5 condition detail (dialog,
   drawing, panel text); US6 materials, new kinds, covered teeth, failed restorations, missing detail, warnings.
5. **P2 — Part A**: US7 peri-implant, chart mobility (+ reading source), ortho, laterality; US8 keyboard, touch,
   filters, wisdom teeth, presets, written summary, suggestions (rule table + endpoints + UI), planned changes,
   layers.
6. **P2 — Part B**: migration `perio_depth`; US9 indices, recession, exam type, summary P11; US10 orders, modes,
   row fill/paint, copy, quick view, highlights, dictation + org setting; US11 assessment, recall (+ 020 follow-up
   source), stability report, add to findings; US12 graph fill/overlay, comparison classes, history, heatmap,
   time-lapse, timeliness; microbiology module (US15 data part).
7. **P3 — Part E**: migration `clinical_exchange`; US13 reports (react-pdf lazy, fonts, PNG/SVG, file as document,
   report events); US14 exports (FHIR, CSV/XLSX, QR, cohort), import with preview; US15 research (surface areas,
   3D/glTF, calibration, change statistics).
8. **Polish**: full suites, lint, build and chunk report; migration rehearsal on a copy of the dev DB; performance
   checks; quickstart walk EN/AR; docs (`phases.md`, `status-report.md`, `CLAUDE.md` structure, constitution Known
   drift pointer billing → 022); merge (owner-started `/speckit-implement`).

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| `@react-pdf/renderer` (MIT, ~440 KB gz, lazy) | US13 PDFs as a Blob (download + *Save to documents*) with correctly shaped Arabic and bidi using the self-hosted Cairo TTFs | `window.print` gives no Blob; jsPDF + svg2pdf.js cannot shape Arabic with Cairo (36 presentation-form glyphs missing, poor bidi); pdfmake has no RTL; a server headless browser is a heavy runtime dependency |
| `three` (MIT, ~147 KB gz with OrbitControls + GLTFExporter, lazy) | US15 3D periodontal model and glTF export | OGL (~16 KB) has no lit materials or exporter — would need hand-written shaders and a .glb writer |
| `qrcode-generator` (MIT, ~7 KB gz, lazy) | US14 QR of ~1,800 digits | Hand-writing Reed–Solomon + QR masking is error-prone; `qrcode` pulls Node-oriented deps |
| `write-excel-file` (MIT, ~20 KB gz, lazy) | US14 Excel export with right-to-left sheets | `exceljs` ~240 KB and unmaintained since 2023; npm `xlsx` frozen with a CVE; CSV alone does not meet FR-088 "Excel" |
| Registries for summary / tooth history / suggestions / readings | The hub and tooth history need data from six modules without reverse imports (plugin seam, constitution VI "no duplication", 011 clinical-hooks design) | Direct imports would create cycles (perio ↔ dental, encounter ↔ dental); client fan-out breaks FR-005/SC-002 and duplicates permission logic |
| JSON columns with fixed key sets (`surface_details`, `suggested`, `counts`, `items`) | Per-surface caries detail (≤ 6 surfaces), the suggestion snapshot with reasons, the 12-species panel and the import preview are small fixed-shape documents read whole | Extra tables would add joins for data never queried by its parts; keys and values are validated at the boundary against fixed lists |
| One very large feature | Owner decision (2026-10-01) | Split into 3 features was offered and declined; mitigated by four migrations and story-ordered tasks |
