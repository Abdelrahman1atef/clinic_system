# Research: Clinical Depth and Patient Hub (021)

Decisions R1–R30 resolve every open point of the Technical Context. Sources for clinical values are listed with the
decision that uses them; integration points come from a code survey of `021-clinical-depth-patient-hub` at `076ae4f`
(master `8e1eb02` + 020 spec).

## Part 0 — Shape of the work

### R1 — One feature, four migrations, built story by story

- **Decision**: one feature (owner decision) with **four migrations**, each created when its part starts:
  `hub_cycle` (Part C/D), `chart_depth` (Part A), `perio_depth` (Part B), `clinical_exchange` (Part E). Each
  migration carries its own permission data step (019 pattern, `migrations/20260930131142_perio_charting` lines
  92–114, tested like `tests/migrations/perio-grants.test.ts`).
- **Rationale**: the spec has 15 stories; separate migrations let each part be implemented, tested and reviewed on its
  own and keep a failed part from blocking the others. Tasks follow the story priorities.
- **Alternatives**: one migration (rejected: one huge, hard-to-review change; any later fix would have to edit an
  applied migration); four features (rejected by the owner).

### R2 — Dependency on 020 (front-desk intake)

- **Decision**: 021 is implemented after 020, which is now implemented and merged (2026-10-01, MVP v1.15).
  - **Reading the intake**: through 020's lookups `forAppointment`, `forEncounter` and `latestForPatient`
    (`server/src/modules/intake/intake.service.ts`; no access check, the caller checks). The hub's `intake` summary
    source (R4) is written in 021 as `intake.summary.ts` in 020's module, because the summary registry is 021's.
  - **Recording**: the *Record intake* actions on the Today board open 020's `IntakeDialog` and call 020's
    endpoints (`PUT /appointments/:appointmentId/intake`).
  - **Recall rows** (rule P20): a second row kind, `recall`, registered with 020's `registerFollowUpSource`
    (`server/src/modules/follow-up/follow-up.sources.ts`).
  - The full list of 020 names is in tasks.md under T002.
- **Rationale**: the names were left open while 020 had only a spec; they are fixed now that its code exists.
- **Alternatives**: build intake inside 021 (rejected: owner kept 020 separate).

## Part C — Patient hub

### R3 — Tabs, not scrolling sections

- **Decision**: new kit primitive **`Tabs`** (`components/ui/Tabs.tsx`: `role="tablist"`, roving focus, arrow keys
  mirrored in Arabic, `aria-controls`, optional count badge) used by a new `PatientHub` page that replaces
  `PatientProfile.tsx`. The active tab lives in the URL search param `?tab=` (`overview` default); old `#overview`,
  `#plans`, `#chart`, `#perio`, `#documents` anchors map to tabs once on load (`hubTabFromHash`). Each tab is a
  component that fetches on first mount and stays mounted (hidden) afterwards so returning is instant.
  `ProfileSectionBar` (014) is retired from the profile (still used nowhere else → removed with its test).
- **Rationale**: clarified (tabs, one at a time); URL param keeps the browser back button working (FR-002) and makes
  links shareable; a kit primitive is required by constitution IV.
- **Alternatives**: hash routing (rejected: hashes are already used for in-page anchors of the visit steps);
  nested routes `/patients/:id/perio` (rejected: re-mounts the header on every switch and breaks existing links).

### R4 — Summary from registered sources

- **Decision**: `GET /patients/:id/summary` (patients:read) is assembled by `patient.summary.ts` from **summary
  sources** registered by modules, mirroring `registerTimelineSource` (`patient.timeline.ts:26-37`):
  `{ key, permission?, load(patientId, orgId, viewer) }`. Sources: `appointments` (next + upcoming 5, own scope),
  `encounters` (last 3, counts), `findings` (open suspected/provisional diagnoses), `dental` (active conditions by
  type), `perio` (last completed exam summary + the one before + assessment + recall), `plans` (active with
  completed/total items), `documents` (5 most recent, privacy per §16 rule 8), `intake` (registered by 020). A
  source whose permission the caller lacks is skipped; sources run in parallel (`Promise.all`); one failing source
  returns `null` for its key and logs, never failing the whole response. Not cached (permission-dependent).
- **Rationale**: keeps the patient module free of imports from clinical modules (plugin seam, as 011/012/019 did
  for the timeline); FR-003/FR-005.
- **Alternatives**: client fan-out of 8 requests (rejected: FR-005, SC-002); a cached summary (rejected: per-role
  filtering would need a cache key per permission set).

### R5 — Timeline paging with a cursor

- **Decision**: `GET /patients/:id/timeline?types&before&limit` (limit 1–100, default 50). Cursor = base64url of
  `occurred_at|type|id`. Each `TimelineSource.load` gains an optional `{ before?, limit }`; sources query
  `occurred_at < before` ordered desc with `take: limit` (appointment's 100-row cap is removed), the service merges,
  sorts and cuts at `limit`, and returns `next_cursor` from the last item (null when fewer than `limit`). The
  existing `take` parameter stays as an alias of `limit` for one release (existing client callers).
- **Rationale**: FR-008 (no fixed cap); avoids loading every source fully (today `loadTimeline` loads and sorts all
  in memory, `patient.timeline.ts:43`).
- **Alternatives**: offset paging (rejected: unstable across merged sources).

### R6 — Per-tooth history

- **Decision**: `GET /patients/:id/teeth/:toothNumber/history?kinds` (dental_chart:read), built in
  `patient.tooth-history.ts` from **tooth-history sources** registered by modules (same registry shape as R4):
  dental (status/detail changes from the audit trail of the tooth record through `auditService` entity history,
  conditions with status changes, tooth procedures incl. `covered_teeth` matches), encounter (findings whose
  `tooth_numbers` contain the tooth, encounters:read), treatment-plan (planned items, treatment_plans:read), perio
  (per completed exam: deepest pocket, bleeding sites, mobility, furcation, recession, perio_chart:read) and
  document (tagged documents, documents:read + privacy). Entries `{ kind, occurred_at, source: {type,id,number?},
  data }` newest first; the improved/stable/worse mark (§7 rule 10) is computed in the perio source.
  Client: `components/patients/ToothHistoryDrawer.tsx` (kit `Modal` in a side-sheet variant, R25) opened from the
  chart's tooth panel, the perio grid's tooth header, the visit chart and the hub snapshot.
- **Alternatives**: client-side merge of existing per-module endpoints (rejected: 5 requests and duplicated
  permission logic).

## Part D — Appointment and visit cycle

### R7 — Visit link, cancelled visit, open-visit guard

- **Decision**:
  - `APPOINTMENT_INCLUDE` (`appointment.repository.ts:6`) gains the non-cancelled encounter (`encounters: { where:
    { status: { not: 'cancelled' } }, select: { id, encounter_number, status, started_at }, take: 1 }`);
    `serialize` (`appointment.service.ts:36`) emits `encounter` only when the caller has encounters:read.
  - `cancelEncounter` (`encounter.service.ts:278`) calls a new `appointmentService.applyEncounterTransition(...,
    'checked_in')` inside its transaction; allowed only from `in_progress`; audited as an appointment update with
    description `appointment.encounter_cancelled`.
  - `transition()` (`appointment.service.ts:536`) refuses `complete` with 409 `appointment.visit_open` and
    `{ encounter_id }` when a non-cancelled encounter of the appointment is `in_progress`.
  - The `TRANSITIONS` table (`appointment.constants.ts:11`) is unchanged for user actions; the new move is
    encounter-driven only, like v1.12's reopen move.
- **Rationale**: §8 rules 14–16; state-machine tests cover the new move (constitution IX).

### R8 — Walk-in visit appointment

- **Decision**: `createEncounter` without `appointment_id` (`encounter.service.ts:157-170`) calls
  `appointmentService.createWalkInForEncounter(tx, { patient, branch, provider, type })` in the same transaction:
  sequence-backed number, `date` = clinic today, `start_time` = now (rounded down to the minute), `end_time` =
  start + provider `slot_duration` (else 30), `source` walk_in, `type` from the request (default emergency), status
  `in_progress`, `check_in_time` = now. Booking rules are skipped; provider/room overlap is computed and returned as
  `warnings: ['appointment.walk_in_overlap']`. The appointment create is audited (service-recorded, `create`).
  Availability caches for that branch/date are invalidated (`shared/cache.ts invalidateAvailability`).
- **Alternatives**: a new `walk_in` appointment status (rejected: no state-machine change needed).

### R9 — Rebooking a past appointment

- **Decision**: `rebooked_from` added to `APPOINTMENT_CREATE_FIELDS` and the create validator (UUID; the referenced
  appointment must be no_show or cancelled, same patient and branch, else 422 `appointment.rebook_invalid`). Client:
  `AppointmentDialog` shows *Rebook* for past no-show/cancelled appointments as a navigation to `/appointments` with
  a `BookingRequest` carrying `{ bookPatient, providerId, serviceId, duration, type, rebookedFrom }` and the date of
  *Next available*; future ones keep the existing in-place re-book.

### R10 — Today board

- **Decision**: `GET /appointments/today?date&branch_id&provider_id` (appointments:read, own scope) returns cards
  (appointment + patient name/number/alert flags + provider + room + `check_in_time` + encounter status/start + 020
  intake flag). Client page `pages/Today.tsx` at `/today`: provider columns (stacked on narrow screens), groups per
  §8 rule 18, live timers computed client-side, polling every 30 s while the tab is visible plus refresh after own
  actions, date picker and provider filter. *Home*: `/dashboard` stays the home route for everyone; for users who may
  read appointments it renders the clinic dashboard with this board as its waiting list (R37, session 2), otherwise
  the existing page. Holiday → *Closed* banner (branch holiday lookup already used by the
  calendar).
- **Alternatives**: server-sent events (rejected: no push infrastructure yet; polling meets "within one minute").

### R11 — Visit page strip, follow-up after completion, next steps

- **Decision**:
  - `components/patients/PatientStrip.tsx` (name link, age, gender, alert chips, optional intake values, optional
    appointment link) used by `Encounter.tsx` (inside the sticky header under the `StepBar`), `PerioExam.tsx`,
    `PerioCompare.tsx` and `TreatmentPlan.tsx`. It reads from the page's already-loaded patient object; the intake
    comes from 020's encounter payload.
  - `PUT /encounters/:id/follow-up` (encounters:update with scope) bypasses `assertEditable` (`encounter.service.ts:94`)
    for `completed` encounters only (cancelled refused); validator reuses the follow-up field validators; audited by
    the encounters registry entry.
  - `FollowUpCard` keeps *Save* and *Book follow-up* visible on completed visits for users who may; `BookingRequest`
    gains `notes`, filled from `follow_up_notes` (`Appointments.tsx:24` consumes it into the booking form's notes).
  - *Next steps*: `components/encounters/NextStepsPanel.tsx`; shown when `sessionStorage['visit.justCompleted']`
    equals the encounter id (set on successful completion, cleared on route leave), so it survives a reload but not
    a later visit. *Create invoice* renders only when a `billing` feature flag exists (none in 021).
  - Back links: `backTo` search param (`?from=perio`) on links into exam/plan pages; *Back to patient* builds
    `/patients/:id?tab=<from>`.
  - Visit summary rows for perio exams and documents linked to the encounter (`summaryWarnings.ts` stays
    warning-free for them; `VisitSummaryCard` adds the rows).
  - Periodontal card in the *Chart* step: `components/perio/EncounterPerioCard.tsx` using
    `GET /patients/:id/perio-exams` (already returns `encounter_id`) filtered client-side.

### R12 — Chart-derived suggestions

- **Decision**: rule table `server/src/shared/finding-rules.ts` (pure): `{ key, match(condition, tooth) → code |
  null }` over condition type + detail + surface details; the full table is in [data-model.md](./data-model.md)
  §A.4 (e.g. `caries` limited to enamel on O → K02.51, on other surfaces → K02.61; into dentine → K02.52 / K02.62;
  root caries → K02.7). It is exported for documentation and covered by reference cases.
  Encounter cannot import dental (plugin seam), so `shared/clinical-hooks.ts` gains `registerFindingSuggestionSource`
  — dental registers a source that returns `{ rule_key, tooth_number, code }[]` for the encounter's teeth. The
  encounter service resolves codes to active catalogue items of the organisation, drops matches already recorded
  (same code + tooth) and dismissed ones (`finding_suggestion_dismissals`). Client: a *Suggested from the chart*
  group at the top of `EncounterFindingsCard` with *Add* / *Dismiss*.
- **Rationale**: §9 rule 22, §10 rule 21; no AI; nothing created without the user.
- **Note**: the code list was checked against `clinical-catalog.seed.ts` — every K02/K03/K04/K05 code, K08.1xx,
  K08.3 and K08.4xx is seeded; K07 is not (no suggestion uses it).

## Part A — Dental chart depth

### R13 — Condition detail as columns + one shared rules file

- **Decision**: `tooth_conditions` gains `detail` (enum `ToothConditionDetail`), `lesion_type` (enum
  `PeriapicalLesionType`), `surface_details` (JSONB), `secondary`, `under_crown`. Allowed values per type, material
  per kind, kind × tooth-state combinations and contradiction warnings live in a new pure module
  `server/src/shared/dental-rules.ts`, mirrored line by line in `client/src/components/dental/rules.ts` and checked
  by a shared JSON fixture (`tests/fixtures/dental-rules-reference.json`, same parity pattern as
  `perio-reference.json`). `dental.validator.ts` validates shapes; `dental.service.ts addCondition/updateCondition`
  and `validateBeforeProcedureSave` (`:379`) call the rules (422 per field); warnings are returned as
  `warnings: string[]` (translation keys) on condition, procedure and tooth writes.
- **Alternatives**: one free JSON `attributes` column (rejected: constitution VI typed enums; unqueryable);
  separate tables per detail (rejected: needless joins).

### R14 — Materials and new kinds

- **Decision**: `tooth_procedures` gains `material_code` (enum `DentalMaterial`), `parapulpal_pin`, `covered_teeth
  Int[]`; `DentalProcedureKind` gains 11 values (MVP v1.16). The procedure `dental` object accepts `material_code`,
  `parapulpal_pin`, `covered_teeth`. `ProcedureDialog` replaces the material `Input` (`:378`) with a kit `Select`
  filtered by kind (free text `Input` only for kind `other`); removable/bar kinds open *Pick on chart* in
  several-teeth mode for `covered_teeth`. `reconcileProcedure` (`dental.service.ts:434`) places the row on the
  lowest covered tooth. `STATUS_BY_KIND` unchanged (no new automatic status). Services may set the new kinds as
  `dental_kind` (022 admin UI); the seed adds services for dentures, healing abutment, locator, apicoectomy,
  endo dressing and crown preparation (insert-only, as 017's seed).
- **Imported work** (R29): `procedure_id` becomes nullable with a CHECK (`procedure_id IS NOT NULL OR
  clinical_import_id IS NOT NULL`); the unique index on `procedure_id` stays (NULLs are distinct in PostgreSQL).

### R15 — Tooth record fields, latest mobility

- **Decision**: `tooth_records` gains `missing_detail`, `mobility` (+ `_recorded_at`, `_recorded_by`),
  `ortho_appliance`, `ortho_drift`, `ortho_vertical`, `ortho_rotated`. `validateUpdateTooth` (`dental.validator.ts:30`)
  accepts them; `updateToothStatus` (`dental.service.ts:196`) clears `missing_detail` on status change. The latest
  mobility needs perio data, and perio already depends on dental (`toothStatusesByNumber`), so dental must not import
  perio: `shared/clinical-hooks.ts` gains `registerToothReadingSource` (perio registers "latest completed exam's
  mobility per tooth"); the teeth list returns `mobility_latest: { value, source: 'chart'|'perio', at }`.

### R16 — Drawing

- **Decision**: extend `work.ts` (`workOf` `:76`, `DRAWN_KINDS` `:14`) with the new kinds and material colours (token
  classes only: new `--color-material-*` tokens in `styles/tokens.css`, checked by `tokens.test.ts`), the Basic
  `Odontogram.tsx:232` with crown-level marks, and the Advanced `anatomical/SideTooth.tsx` (`GLYPH_OF` `:23`) with
  root-level drawing (apicoectomy cut, partial canal fill, fixture bone loss, attachment caps, denture band). The
  016 artwork (MIT) is reused; new glyphs are hand-drawn SVG paths in `anatomical/glyphs.ts`. Layers `pulp`, `bone`,
  `ortho` are props from the `chart_layers` preference.

### R17 — Chart productivity

- **Decision**:
  - Keyboard: `useToothActivation.ts` gains arrow-key navigation over `readingOrderOf` (016 `teeth.ts`), mirrored with
    the visual order (the chart is always LTR, so arrows are never swapped in Arabic for the chart itself) and Escape
    to clear.
  - Touch: `useChartTouch.ts` — pointer events; long press 500 ms (cancels the tap), two-pointer pinch → CSS
    `transform: scale()` clamped 0.5–3 with a *Reset zoom* button; tap opens a new kit **`Popover`**
    (`components/ui/Popover.tsx`, anchored, Escape/outside closes, top-layer aware via `topLayer.ts`) with the tooth's
    quick actions; long press opens the full `ToothPanel` actions in the same popover.
  - Filters: `geometry.ts REGION_FILTERS` (`:78`) gains status filters (computed from teeth) and front-six / molar
    groups.
  - Hide wisdom teeth: `hide_wisdom_teeth` preference; teeth 1, 16, 17, 32 hidden unless they have any record or are
    selected.
  - Presets: `components/dental/PresetsMenu.tsx` composing existing endpoints (bulk status, chart settings, 011 bulk
    planning) behind a confirmation listing affected teeth.
  - Written summary: `chartText.ts` (016) gains `describeMouth(teeth, grouping, t)`.
  - *Planned changes*: `components/dental/PlannedChanges.tsx` from teeth + `plannedWorkOf`.

## Part B — Periodontal depth

### R18 — Columns, summary and Cairo in `shared/perio.ts`

- **Decision**: columns per data-model; `summarize` (`shared/perio.ts:109` + mirror `metrics.ts:108`) gains plaque %,
  mean PI/GI/mPI/mBI and recession sites with `null` when nothing was assessed; new pure `cairoType(side readings)`
  and `recessionOf(gm)`. `perio-reference.json` gains `exam_c` covering indices, recession and implants (server and
  client copies updated together). The tooth-save validator (`perio.validator.ts:53-68`) and the save loop
  (`perio.service.ts:258-276`) accept the new fields; implant-only fields refused on natural teeth (rule P13).

### R19 — Probing orders and entry modes

- **Decision**: `PROBING_ORDER` (`shared/perio.ts:66`) becomes `probingOrder(kind, custom?)` built from the private
  `pass()` helper (`:56`), with `standard` = the existing constant (default, unchanged order), `bern`,
  `right_to_left` and `custom` (validated: 8 segments, each once, direction `md`|`dm`). The grid
  (`PerioEntryGrid.tsx` `nextStepKey` `:309`) reads the preference. `pairs` mode adds a GM-then-PD sub-step per site;
  `passes` keeps `switchPass` (`:389`). The custom order is edited in `PerioOrderDialog.tsx` (kit `Select` per slot
  + `SegmentedControl` for direction). The Bern order is taken from perio-tools' fallback sequence (upper buccal
  18→28, upper palatal 28→18, lower buccal 38→48, lower lingual 48→38 in FDI) and labelled "University of Bern";
  the owner confirms it in the walk.

### R20 — Row fill, paint, highlights, quick recall view

- **Decision**: grid row headers become focusable cells; click toggles the row for the tooth side, Shift+click
  clears, pointer-drag across site cells paints (pointerdown sets the value, pointerenter applies it while the
  pointer is down); keyboard: Space / Shift+Space on a row header. Changes go through the existing per-tooth save
  queue. Highlights are a `Chip` group bound to the graph and grid. Quick recall view: `PerioOcclusalOverview.tsx`
  (4 surfaces per tooth from site groups: B = mb/b/db, L = ml/l/dl, M = mb/ml, D = db/dl), colour by worst depth
  band and bleeding, plus plaque / missing per FR-080.

### R21 — Copy from a previous exam

- **Decision**: `POST /perio-exams/:id/copy { layers, source_exam_id? }` under `withExamLock`; refused per layer when
  the draft holds any value of it (422 `perio.copy_layer_not_empty`); one transaction; one audit entry per exam
  (`update`, description lists layers). `copied_layers` per reading; `saveTooth` removes a layer from
  `copied_layers` when any of its values changes for that tooth. `DELETE /perio-exams/:id/copy?layers=` clears values
  still marked copied. Client: *Copy from last exam* menu on a draft with layer checkboxes and *Undo copy*.

### R22 — 2018 assessment and recall

- **Decision**: pure `server/src/shared/perio-assessment.ts`: `assess(exam, { ageYears, risk, boneLossPct })` →
  `{ diagnosis, stage, extent, grade, reasons[], missing[] }` and `suggestRecall(summary, risk, maxFurcation)` per
  MVP P19/P20; anatomy tables (root length per tooth type, Wheeler's/Nelson 2019; root surface area per tooth type,
  Yamamoto 2006 / Gu 2017 via Chan et al. 2025 Table 13; third molars = second molar values, flagged estimate) in
  `shared/perio-anatomy.ts`. Reference cases in `tests/fixtures/perio-assessment-reference.json` (stage I–IV, grade
  A–C, extent, health/gingivitis, recall 3–12 with each modifier). No client mirror: the assessment is computed on
  the server at completion and on every `PUT /assessment` (risk factors change the grade/recall), and returned.
- **Sources**: Tonetti, Greenwell & Kornman, *J Clin Periodontol* 2018;45 Suppl 20:S149–S161 (AAP staging chart,
  perio.org); Papapanou et al. 2018 S162–S170 (case definition); Chapple et al. 2018 S68–S77 (health/gingivitis);
  Ramseier et al., *J Clin Periodontol* 2019;46(2):218–230 and Ramseier, *Periodontol 2000* 2024;95(1):129–155 — the
  interval table and modifiers as implemented by perio-tools (`/spt/js/renderer/interval_renderer.js`); Cairo et al.
  2011; Miller 1985.
- **Codes for *Add to findings***: K05.311/312/313 (localised slight/moderate/severe), K05.321/322/323 (generalised
  and molar-incisor), K05.10 (plaque-induced gingivitis) — confirmed in ICD-10-CM and seeded.

### R23 — Graph, history, comparison

- **Decision**: `PerioGraph` (`PerioGraph.tsx:49`) gains `compareWith?`, `highlights`, `mirror` and pocket fill
  (polygon between the GM and AL lines) and implant drawing (fixture art from 016). `shared/perio.ts compareExams`
  (`:190`) gains per-site class (improved/stable/worse), `closedPockets` and `needsTreatment` ranking. History:
  `GET /patients/:id/perio-history` returns completed exams `[{ id, date, type, summary, assessment, sites:
  Uint8-like compact arrays }]` (≈ 192 values × 3 per exam); client `PerioHistory.tsx` (columns), `PerioHeatmap.tsx`
  (sites × exams, token colour scale), consecutive bleeding marks, a time-lapse (`setInterval` stepping exams through
  `PerioGraph`, pause/loop), recall timeliness (±30 days vs the previous assessment's chosen interval).

### R24 — Voice dictation

- **Decision**: `client/src/components/perio/dictation/` — `useDictation` wraps `SpeechRecognition` /
  `webkitSpeechRecognition` (continuous, interim off), `parseUtterance(text, lang)` (pure, tested) maps English and
  Arabic number words / digits (Western and Arabic-Indic) 0–15, negative margins ("minus" / "ناقص"), commands
  (bleeding/نزيف, pus/صديد, plaque/لويحة, skip/تخطي, next tooth/السن التالي, tooth NN site, undo/تراجع, stop/توقف) and
  dispatches the grid's existing actions. Gate: `organization.voice_dictation_enabled` (from the login payload's
  organisation) **and** the `voice_dictation` preference **and** feature detection. `processLocally: true` is
  requested for English when `SpeechRecognition.available` reports on-device support; the control's notice says
  audio goes to the browser vendor otherwise (Arabic is never on-device in Chrome today). Not supported → no
  control (Firefox; Edge is unreliable and treated as supported only if the constructor exists).
- **Sources**: MDN SpeechRecognition / processLocally; Chrome on-device explainer (language list without Arabic).

### R25 — Microbiology

- **Decision**: new server module `microbiology` (routes/controller/service/repository/validator/constants),
  resource `microbiology` read/write; panel codes in `microbiology.constants.ts` (12, MVP P23). Client
  `components/perio/MicrobiologyCard.tsx` in the hub's *Periodontal* tab, hand-drawn SVG radar chart (12 axes,
  exponent 0–9) and a two-sample comparison table. No chart library.

### R26 — Research figures

- **Decision**: pure `server/src/shared/perio-research.ts`: `surfaceAreas(exam)` (per-site share = 1/6 of the tooth's
  root surface area; lost share = min(1, AL / root length); inflamed = bleeding sites' shares), `icc21(pairs)`
  (Shrout & Fleiss 1979: (BMS − EMS)/(BMS + (k−1)EMS + k(JMS − EMS)/n)), `blandAltman` (bias ± 1.96 SD),
  `pearson` (+ two-sided p from Student-t via the regularised incomplete beta), `chiSquare2x2` (p from the
  regularised upper incomplete gamma: series for x < a+1 else Lentz continued fraction; ln Γ by Lanczos g=7) —
  ≈ 150 lines, checked against R/scipy reference values (χ²=3.841, df=1 → p≈0.05). Endpoints under
  `perio_chart:analyze`. Client: `PerioResearch.tsx` (lazy) with the calibration table and an SVG Bland–Altman plot;
  `Perio3DView.tsx` (lazy chunk with `three`): one stylised tooth per position (crown box + root cylinder scaled to
  root length), attachment-loss band coloured, bleeding sites red, WebGL feature check with fallback text,
  render-on-demand, disposed on unmount; *Download glTF* imports `GLTFExporter` on click (`binary: true` → .glb).

## Part E — Print and exchange

### R27 — PDF reports in the browser with `@react-pdf/renderer`

- **Decision**: `@react-pdf/renderer` 4.9.x, lazy-loaded on *Print / Save PDF*. Cairo TTFs from
  `client/public/fonts/cairo/` registered with `Font.register`; Arabic pages use `direction: 'rtl'` and
  `row-reverse` rows; charts are embedded as PNG produced by R28 (never mirrored). Documents:
  `reports/ChartReport.tsx`, `PerioReport.tsx`, `VisitReport.tsx`, `StabilityReport.tsx`. `pdf(doc).toBlob()` →
  download and/or `documents.upload(..., { category: 'report', encounter_id })`. Each produce calls
  `POST /report-events` (audit `print`). A short Cairo ligature check is a test (react-pdf issue #3406).
  *Print* (browser print stylesheet) stays as a no-download option.
- **Rejected**: jsPDF + svg2pdf.js (Cairo lacks 36 presentation-form glyphs jsPDF needs; poor bidi); pdfmake (no RTL);
  server-side headless browser (heavy runtime dependency; charts already render in the browser); `window.print` only
  (no Blob for *Save to documents*).

### R28 — SVG to PNG/SVG without a dependency

- **Decision**: `client/src/utils/svgImage.ts`: clone the chart/graph SVG, inline computed fills/strokes (token
  classes → literal values via `getComputedStyle`), embed Cairo as a base64 `@font-face` in the SVG `<style>`, set
  `xmlns`/size, `img.decode()`, draw on a canvas at 2× (capped to 16.7 M px) and `toBlob('image/png')`; SVG download
  is the serialised clone. No `<foreignObject>`.

### R29 — Exchange module

- **Decision**: new server module `clinical-exchange`:
  - `fhir.ts` builds a FHIR R4 `Bundle` (type `collection`): `Patient` (omitted or reduced when anonymised),
    `Condition` per tooth condition, `Procedure` per tooth procedure, `Observation` per tooth status and per perio
    reading (LOINC 32910-2 probing depth, 32911-0 recession, 32912-8 attachment level, 85272-3 bleeding, 34015-8
    furcation, 34005-9 mobility, grouped under panel 86603-8 per exam); body site coded in
    `http://terminology.hl7.org/CodeSystem/ADAUniversalToothDesignationSystem` and in `urn:iso:std:iso:3950` (FDI,
    used by RAO; unofficial system URI noted). Sites as an extension `site` code (mb/b/db/ml/l/dl).
  - `csv.ts` builds CSV (UTF-8 BOM for Excel, Arabic safe); XLSX is built in the browser from the same JSON rows
    with `write-excel-file` (lazy) so the permission check stays on the server endpoint.
  - `anonymise.ts` (pure): drops identifiers per MVP X1, year-only birth date, replaces patient ids by a per-export
    random token.
  - QR: `GET /perio-exams/:id/export?format=qr` returns a compact numeric string (each value + 50 → 2 digits, as the
    reference's `/api/?i=` format, ≈ 1,800 digits); the client renders it with `qrcode-generator` (lazy), error
    correction M (version ≈ 22).
  - Import: `POST /patients/:id/clinical-imports` (multer, JSON only, ≤ 5 MB, `application/json` or
    `application/fhir+json`; `file-signature.ts` is not involved because nothing is stored as a document) parses
    the Bundle, maps known codes, stores a `previewed` `clinical_imports` row with `items[]`; `apply` creates
    accepted items through the dental and perio services in one transaction (rules R13–R14 apply; perio exams
    created completed with `exam_date` from the file), sets `clinical_import_id`, audits each create; `discard`
    marks it discarded.
  - Doctor own scope for anonymised export: the patient has an appointment or encounter with the doctor
    (`shared/guards.ts` helper).

### R30 — Permissions, preferences, organisation setting, audit

- **Decision**:
  - `config/permissions.ts` rows: `perio_chart:analyze` (O/A/D), `microbiology:read|write` (O/A/D/As),
    `clinical_data:export` (O/A), `clinical_data:export_anonymised` (O/A/D own), `clinical_data:export_cohort` (O/A),
    `clinical_data:import` (O/A). Data steps per migration grant system roles; custom roles get nothing. The §20
    replay (`tests/rbac/matrix.test.ts`) and auth matrix include every new route.
  - Preferences (`user.constants.ts:24-30` `PREFERENCE_VALUES`, string enums only today): the validator gains typed
    kinds — `boolean` (`perio_graph_mirror`, `hide_wisdom_teeth`, `voice_dictation`), `string[]` subset
    (`perio_indices`, `chart_layers`) and the `perio_probing_custom` object (8 segment/direction pairs); enum keys
    `perio_probing_order`, `perio_entry_mode`, `chart_summary_grouping`.
  - `Organization.voice_dictation_enabled`: `ORGANIZATION_UPDATABLE_FIELDS` (`organization.constants.ts:7`) +
    validator; route already Organization Write (Owner only per §20); returned in the login payload's organisation.
  - Audit (`audit.registry.ts`): entries for `microbiology-samples`, `clinical-imports`, the encounter follow-up and
    suggestion routes (nested), perio copy/assessment (perio-exams nested); exports use action `export` and reports
    `print` (both already in `AuditAction`). Summary, timeline and tooth history are ordinary reads, not sensitive
    ones (consistent with today's timeline), so no `readSubs` entry is added for them; exports and imports are the
    sensitive actions and are always audited.

## Part F — Clinic workspace (owner notes, clarification session 2)

### R31 — Top bar and collapsible side menu

- **Decision**: `layout/TopHeader.tsx` becomes the control bar: organisation logo (or name) at the start, patient
  search, bell (`AlertsBell.tsx`), waiting-list button (`QueueDrawerButton.tsx` → kit `Modal` sheet with the
  `TodayBoard` in compact mode), main-menu button, time-format and language toggles, and a `UserMenu.tsx` (kit
  `Popover`: profile, sign out, sign out of all devices) — the user block and sign-out buttons move out of
  `Sidebar.tsx:74-104`. `Sidebar` gets a collapsed rail state (icons only, labels as tooltips) driven by the new
  `sidebar_collapsed` preference; under the `md` breakpoint it becomes a drawer opened by the menu button (kit
  `Modal` sheet, start side). The shell already pins the header (`AppShell.tsx:17-25`), so it stays visible inside
  visits. No light/dark button (dark mode is a later feature).
- **Alternatives**: keep sign-out in the sidebar (rejected: the owner wants the user button in the bar; a collapsed
  rail would hide it).

### R32 — Derived alerts

- **Decision**: `GET /users/me/alerts` (self-service) assembled from **alert sources** registered by modules (same
  registry shape as R4): appointment (patients waiting for me), perio (recalls due ≤ 7 days, needs perio_chart:read),
  encounter (follow-ups due ≤ 7 days), patient coverage (expired/expiring ≤ 30 days for patients booked in the next 7
  days). Each `{ kind, severity, title_key, params, link }`. Count shown on the bell; polled with the Today board
  (30 s while visible). No table (stored notifications are communication 023).

### R33 — Photos and logo

- **Decision**: reuse `shared/storage.ts` (`LocalFileStorage`, atomic writes) and `shared/file-signature.ts`
  (`detectFileType` — accept `jpeg`/`png` only, ≤ 2 MB) through a small shared helper `shared/images.ts`
  (`storeImage(kind, ownerId, file)` → key under `images/{org}/{kind}/{id}`); multer single-file middleware like
  `document.upload.ts`; streaming reads through `fileResponse` with `Cache-Control: private, max-age=300`. Keys stored
  in `organizations.logo`, `users.avatar`, `patients.photo_key`; the previous file is deleted after the new key is
  committed (images are not medical records). Client: kit `FileTrigger` + an `ImageAvatar` component (initials
  fallback) used by every card; images fetched as blobs with the axios client (auth header) and cached per session.

### R34 — Coverage model

- **Decision**: tables `insurance_companies` and `patient_coverages` (data-model Migration 1); a partial unique index
  `(patient_id) WHERE is_current` guarantees one current coverage; `PUT /patients/:id/coverage` closes the current
  row and inserts the new one in one transaction (patient-level advisory lock). Expiry status is computed
  (`expired`, `expiring`, `valid`) in `shared/coverage.ts`, never stored. Module: `coverage` inside the patient module
  folder (`patient.coverage.{service,repository,validator}.ts`) plus a new `insurance-company` module (full file set).
  Billing (022) reads the current coverage at invoicing.

### R35 — Visit category

- **Decision**: pure `shared/visit-category.ts`: `categoryFor({ consultations, closedCases, windowDays, day, tz })` →
  `{ category, anchorEncounterId, followUpsSince, anchorDate }` (inclusive window, organisation time zone via
  `shared/time.ts`). The encounter service computes it in `createEncounter` (same transaction) and stores
  `visit_category`; `GET /appointments/visit-category` serves the booking dialog and the pre-visit box; the Today board
  cards use the fixed value when an encounter exists, else the rule for the card's date (one batched query per
  board). `BookAppointmentDialog.tsx:101-114`'s returning-patient guess is replaced by the rule. `PUT
  /encounters/:id/case` sets/clears `case_closed`. Reference cases in `tests/fixtures/visit-category-reference.json`.
- **Rationale**: owner decision (window per clinic, same doctor); frozen on the encounter so billing (022) and
  reports never change retroactively.

### R36 — Search across every identifier

- **Decision**: extend `patient.repository.ts` header search (`:33-49`) and full search (`:67-89`): add
  `middle_name`(_ar), `email`, `national_id` (full search), `phone_secondary` and `whatsapp_number` (canonical
  comparison — `phone_normalized` today covers only `phone`; add `phone_secondary_normalized` and
  `whatsapp_normalized` columns maintained like 013's, with the SQL twin `canonical_phone()` backfill in the
  migration), exact `date_of_birth` when `q` is a date; filters `nationality`, `file_type`, `insurance_company_id`
  (join on the current coverage), `last_visit_from/to` (`last_visit_date`). Indexes: trigram already on names;
  B-tree on `national_id`, `email`, the two new normalised phones. Client: `components/patients/PatientSearchBox.tsx`
  (dashboard) with a *More filters* `Popover`, results as compact patient cards; `HeaderPatientSearch` shares the
  matcher.

### R37 — Dashboard composition

- **Decision**: `pages/Dashboard.tsx` is rebuilt as the clinic dashboard for appointment readers: a three-column top
  row (`MyCard.tsx`, `TodayStats.tsx` from `GET /appointments/today/stats`, `PatientSearchBox`) and the `TodayBoard`
  below (US3) with a title `Button` that refreshes and shows "Updated hh:mm"; visit-category colours from new tokens
  `--color-visit-new`, `--color-visit-followup`, `--color-visit-emergency` (+ text labels). Selecting a card or a
  search result opens `PreVisitPanel.tsx` (kit `Modal` sheet, end side) with `PatientCard`, `VisitFileBox`,
  `DoctorCard`. `/dashboard` stays the home route for everyone; `/today` (R10) remains the Appointments
  *Today* view. Users without appointments:read see the old placeholder dashboard (unchanged until 025).
- **Supersedes**: R10's "home = `/today`".

## Constitution notes

- Four runtime dependencies (client only, all lazy, all MIT): `@react-pdf/renderer`, `three`, `qrcode-generator`,
  `write-excel-file` — justified in the plan's Complexity Tracking.
- Two new kit primitives: `Tabs`, `Popover` (gallery entries + tests, constitution IV).
- New colour tokens for materials, heatmap scale and research charts (token-only styling).
