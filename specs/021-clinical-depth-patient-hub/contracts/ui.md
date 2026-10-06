# UI Contract: 021

Every screen uses only `components/ui` primitives (constitution IV), token utilities, logical properties, and `t()`
keys in `en` **and** `ar`. The tooth chart, perio grid and perio graph stay `dir="ltr"` with the patient's right on
the viewer's left. Actions are shown only when `can()` allows them (the API enforces §20 regardless).

## 1. Kit additions (`components/ui/`, gallery entries + tests)

| Primitive | Contract |
|---|---|
| `Tabs` | `items: {id, label, count?, disabled?}[]`, `value`, `onChange`; `role="tablist"`/`tab`/`tabpanel`, roving tabindex, ←/→ (mirrored in Arabic), Home/End; scrolls sideways when narrow; `aria-controls` |
| `Popover` | anchored to an element or point; opens on the top layer (`topLayer.ts`); closes on Escape / outside click; focus trap optional; `placement` start/end/top/bottom (logical) |

## 2. Patient hub (`pages/PatientHub.tsx`, route `/patients/:id`)

- **`PatientHubHeader`** (sticky): avatar initials · name (EN, AR beneath) · number · age (full age in a tooltip) ·
  gender · phone · status badge (inactive/deceased) · alert chips (allergies, chronic, medications, no-show; each
  opens a list) · *Next appointment* chip (opens the appointment dialog) · perio chip (last exam date, BOP %,
  stage/grade badge, *Recall due* date in warning colour when past) · balance slot (hidden until 022) · quick actions
  (book, start/open today's visit, walk-in, upload, new plan, new perio exam, edit) in a kit `Button` row that
  collapses into a *More* `Popover` on narrow screens.
- **`Tabs`**: Overview · Visits · Appointments · Chart · Periodontal · Plans · Documents · Timeline (counts where
  cheap). `?tab=` in the URL; old `#hash` mapped once.
- **Overview** (`components/patients/hub/OverviewTab.tsx`): cards — *Clinical alerts*, *Open findings*, *Conditions
  by type* (each type → Chart tab with that filter), *Latest intake*, *Active plans* (progress bar), *Periodontal*
  (last summary vs previous, arrows ↑↓ coloured improved/worse, stage/grade, recall), *Recent visits* (3),
  *Upcoming appointments*, *Recent documents* (5). Empty states use `EmptyState`. Every row is a link.
- **Visits** (`VisitsTab.tsx`): kit `Table` — date, number, provider, status badge, complaint, findings, procedures;
  filters status/provider (`FilterBar`); `Pagination`; row → `/encounters/:id?from=visits`.
- **Appointments** (`AppointmentsTab.tsx`): upcoming / past segments (`SegmentedControl`); row → `AppointmentDialog`.
- **Chart** (`ChartTab.tsx`): `DentalChartSection` (as today) + *History* button on the tooth panel → drawer; presets
  menu; *Planned changes*; *Summary* (written); *Print / Image* menu.
- **Periodontal** (`PerioTab.tsx`): exam list (type, date, examiner, BOP %, ≥4/≥6, stage, recall, status) · *New
  exam* · *Compare* · *History* sub-view (columns, heatmap, time-lapse) · assessment card of the last exam ·
  *Microbiology* card · *Research* link (perio_chart:analyze) · *Export* menu.
- **Plans / Documents**: today's sections moved into tabs unchanged.
- **Timeline** (`TimelineTab.tsx`): inline kit `Timeline`, type `Chip` filters, *Load more* (cursor).

## 3. Tooth history drawer (`components/patients/ToothHistoryDrawer.tsx`)

Side sheet (kit `Modal`, `variant="sheet"` — a variant added to `Modal`, end-aligned, full height). Title "Tooth
{{label}}" in the user's notation. Kind `Chip` filters. Entries grouped by date; each shows an icon, a one-line
description (condition + detail, work + material, finding + certainty, plan item + status, perio "PD max 6 mm · BOP
3/6 · M1 · F2" with trend badge, document title) and a link (visit number, plan, exam date, document). Opened from:
`ToothPanel` (*History*), perio grid tooth header (context action), visit chart, hub *Conditions by type*.

## 4. Today board (`pages/Today.tsx`, route `/today`; also the waiting list of the dashboard, §11)

`PageHeader` with date picker, branch (multi-branch users), provider filter, *Book* button. Columns per provider
(stacked cards on narrow screens). Groups: *Not arrived* · *Waiting* (minutes since check-in, warning colour after
20 min) · *In chair* (minutes since start) · *Done* · *No-show / cancelled* (folded). Card: time, patient name +
number, alert icons, room, type badge, intake tick. Card actions (by permission): *Check in*, *Record intake* (020),
*Start visit* / *Open visit* (providers), *No-show*, *Open patient*, *Book follow-up* (done cards with a follow-up
needed). Polls every 30 s while visible; `aria-live="polite"` announces moves. Holiday → `Alert` *Closed — {{name}}*.

## 5. Visit page changes (`pages/Encounter.tsx`)

- **`PatientStrip`** in the sticky header under `StepBar`: name link (`/patients/:id?tab=visits`), age, gender, alert
  chips, intake values (BP, pulse, temp, weight, height, BMI) or *Record intake* (020 permission), appointment number
  link (opens `AppointmentDialog`).
- *Back to visits* → `from` param target (hub tab, Today, or `/encounters`).
- **Findings step**: *Suggested from the chart* group (rule label, tooth, code + name; *Add*, *Dismiss*); laterality
  `SegmentedControl` in `FindingDialog` when no teeth are set.
- **Chart step**: `EncounterPerioCard` (linked exams, last completed exam summary, *New exam*, *Open*).
- **Summary step**: rows *Periodontal exams* and *Documents* (*None* when empty, no warning).
- **`FollowUpCard`**: Save / Book stay after completion for permitted users; booking carries notes.
- **`NextStepsPanel`** after completion: *Book follow-up*, *Back to Today*, *Print visit summary*, (*Create invoice*
  once 022 exists).
- `ProcedureDialog`: material `Select` by kind; *Parapulpal pin* `Checkbox` for fillings; *Covered teeth* via *Pick on
  chart* (several) for removable/bar kinds; warnings shown as `Alert` (warning) after save.
- `ConditionDialog`: *Detail* `Select` per type; lesion type; per-surface ICDAS (`Select` 0–6) and depth (`Select`
  E1–D3) rows for each chosen surface; *Secondary* / *Under crown* `Checkbox`es (caries).

## 6. Appointment dialog & booking

- Shows *Visit {{number}} · {{status}}* with *Open visit* when an encounter exists.
- *Complete* refused → `Alert` with the reason and *Open visit*.
- *Rebook* on a past no-show/cancelled → navigates to booking with patient, provider, service, duration, type and
  *Next available*; booking footer notes "Rebooking {{number}}".

## 7. Dental chart additions (`components/dental/`)

- Drawing per MVP v1.16 *drawing additions* in Basic (`Odontogram.tsx`) and Advanced (`anatomical/SideTooth.tsx`,
  new `anatomical/glyphs.ts`); legend entries in `ChartLegend.tsx`; material colour tokens.
- `ToothPanel`: detail text, material, mobility (with source/date), ortho markers, *Set mobility*, *Orthodontics*
  (`Popover` with Selects), *Missing detail* (missing teeth), *History*.
- Keyboard: ←/→/↑/↓ in reading order, Enter/Space select, Escape clear. Touch: tap → `Popover` quick actions; long
  press → all actions; pinch zoom 50–300 % with *Reset zoom*; arch switch `SegmentedControl` (Upper/Lower/Both).
- Filters (`geometry.ts`): + Implants, Missing, Primary, Permanent, Upper front 6, Lower front 6, Upper molars, Lower
  molars. *Hide wisdom teeth* and layers (*Pulp*, *Bone & gum*, *Orthodontics*) in `ChartSettingsDialog`
  (preferences).
- `PresetsMenu`: Primary dentition · Mixed dentition · Edentulous upper · Edentulous lower · Bridge 13–23 / 12–22 /
  16–26 (and lower mirrors) · Full-arch — confirmation `Modal` listing affected teeth; span presets ask for a draft
  plan (`Select`).
- `PlannedChanges` card: per tooth "Now → After plans".
- `DentalSummary`: written summary with grouping `SegmentedControl` (Jaw / Quadrant / Sextant).

## 8. Periodontal additions (`components/perio/`)

- **Grid** (`PerioEntryGrid.tsx`): index rows (Plaque, PI, GI, mPI, mBI) and recession rows (KTW, Miller, CEJ, Step;
  phenotype per tooth; Cairo shown read-only) toggled by an *Indices* `Popover` of `Checkbox`es (preference); tooth
  note cell; implant status cell on implant teeth; row-header fill / Shift clear / drag paint; *Copy from last exam*
  `Popover` (layer `Checkbox`es, disabled when the layer has values) + *Undo copy*; copied values shown in a muted
  style until changed.
- **Order & mode**: *Probing order* `Select` (Standard, University of Bern, Right to left, Custom…) +
  `PerioOrderDialog` (8 rows: segment `Select` + direction `SegmentedControl`); *Entry* `SegmentedControl` (Passes /
  Pairs).
- **Dictation** (`dictation/DictationControl.tsx`): shown only when allowed (org + preference + support); mic
  `Button` (pressed state), live status text, notice "Audio may be processed by your browser's speech service",
  error toasts for unsupported/network.
- **Graph** (`PerioGraph.tsx`): pocket fill, implant fixture, highlight `Chip`s (Plaque, Bleeding, 5 mm, ≥ 6 mm),
  *Mirror* toggle (preference), *Compare with* `Select` (overlay, legend with two colours).
- **Occlusal overview** (`PerioOcclusalOverview.tsx`) and **quick recall view** toggle.
- **Exam header**: *Type* `Select` (+ label `Input` for custom).
- **Assessment card** (`PerioAssessmentCard.tsx`, completed exams): risk factor fields (`SegmentedControl` smoking,
  diabetes; `Input` HbA1c + date; teeth lost; radiographic bone loss %), suggested values with reasons (each with a
  *?* `Popover` naming the rule), confirm/override (`Select` + reason `Textarea` when different), recall suggestion
  + chosen interval `SegmentedControl` (3/4/6/9/12) + next date, *Add to findings* (visit `Select` when needed),
  *Stability report* (print).
- **Compare** (`PerioCompare.tsx`): site colours improved/stable/worse, *Closed pockets* count, *Needs treatment*
  list, overlay graph, *Change statistics* (Analyze).
- **History** (`PerioHistory.tsx`, `PerioHeatmap.tsx`): per-exam columns, heatmap (sites × exams, token scale),
  repeated-bleeding marks (2/3/4), time-lapse player (Play/Pause/Loop `Button`s, exam date caption), recall
  timeliness badges.
- **Microbiology** (`MicrobiologyCard.tsx`, `MicrobiologyDialog.tsx`): sample list, add/edit dialog (12 `Select`s
  0 / 10¹–10⁹), radar SVG, compare two samples.
- **Research** (`pages/PerioResearch.tsx`, lazy, perio_chart:analyze): *Surface areas* + 3D view
  (`Perio3DView.tsx`, lazy `three`; *Download glTF*); *Calibration* (pick two exams; table + Bland–Altman SVG);
  *Change statistics*.

## 9. Print, images, exchange

- *Print / Save PDF* menu on Chart tab, perio exam, visit (*Next steps* and header), stability report: *Download PDF*,
  *Save to documents* (when documents:upload), *Print* (browser). Spinner while the lazy chunk loads.
- *Image* menu on chart and perio graph: *PNG*, *SVG*.
- *Export* menu (permissions): FHIR, CSV, Excel, exam data file, QR (`Modal` with the code and "anonymised" note).
  `anonymise` `Toggle` shown on and locked for users without identified export.
- *Import* (Owner/Admin) on the Chart tab: `FilePicker` (JSON) → preview `Modal` with a `Table` of items (`Checkbox`
  per item, reasons for unmappable, mismatch `Alert` + confirm `Checkbox`) → *Apply* / *Discard*.
- *Cohort export* (Owner/Admin) on `AdminAuditLog`-style admin page `pages/AdminClinicalExport.tsx`: kind, date
  range, exam type, format → download.
- Organisation settings: *Allow voice dictation* `Toggle` with the explanation (Owner only).

## 10. Locale keys (indicative)

New namespaces in `client/public/locales/{en,ar}/translation.json`: `hub.*`, `today.*`, `toothHistory.*`,
`visit.strip.*`, `visit.nextSteps.*`, `suggestions.*`, `dental.detail.*`, `dental.material.*`, `dental.kind.*` (11
new), `dental.missingDetail.*`, `dental.ortho.*`, `dental.presets.*`, `dental.summaryText.*`, `perio.indices.*`,
`perio.recession.*`, `perio.order.*`, `perio.copy.*`, `perio.dictation.*`, `perio.assessment.*`, `perio.recall.*`,
`perio.history.*`, `perio.compare.*`, `perio.micro.*`, `perio.research.*`, `reports.*`, `exchange.*`, and for Part F
`topbar.*`, `alerts.*`, `dashboard.*` (extended), `previsit.*`, `coverage.*`, `insuranceCompanies.*`,
`visitCategory.*`, `search.*`, `countries.*` (ISO list EN/AR). About 600 client keys and 80 server keys (validation
and refusal messages), all with `ar` twins (parity tests).

## 11. Part F — Clinic workspace

- **Top bar** (`layout/TopHeader.tsx`): logo (`OrgLogo`, name fallback) · `HeaderPatientSearch` · `AlertsBell`
  (count badge, `Popover` list with links, severity colours) · queue button (the waiting list in a `Modal` sheet
  over any page) · main-menu button (collapse/expand rail; drawer under `md`) · time-format and language toggles ·
  `UserMenu` (`Popover`: avatar, name, role, *My profile*, *Sign out*, *Sign out of all devices*). No light/dark
  control.
- **Sidebar**: collapsed rail (icons + tooltips) from `sidebar_collapsed`; the user block moves to `UserMenu`.
- **Dashboard** (`pages/Dashboard.tsx` → `ClinicDashboard` for appointment readers): top row `MyCard` (avatar, name,
  role; providers: employee number, room, specialty; *My income* only once billing exists) · `TodayStats`
  (`StatsGrid` of the seven counts) · `PatientSearchBox` (one field + *More filters* `Popover`; results as compact
  patient cards). Below: `TodayBoard` with a title `Button` "Waiting list" that refreshes, "Updated hh:mm", error
  `Alert` on failure; rows coloured by visit category (tokens `--color-visit-new`, `--color-visit-followup`,
  `--color-visit-emergency`) with a legend and a text label.
- **Pre-visit panel** (`components/patients/PreVisitPanel.tsx`, `Modal` sheet end side): `PatientCard` (avatar, name
  EN/AR, file number, nationality, national ID, gender, age + date of birth, mobile, debt slot hidden until 022;
  actions *Open file*, *Start / Open visit* (providers), *Edit*), `VisitFileBox` (appointment type, category badge,
  file type, company, class, policy number/name, card expiry with status colour, co-pay %, medication co-pay %,
  follow-ups since the consultation, last follow-up date, *Insurance details*), `DoctorCard` (avatar, name,
  specialty, room).
- **Coverage** (`components/patients/CoverageDialog.tsx`): file type `SegmentedControl` (Cash / Discount /
  Insurance); discount %; company `Combobox` (active companies), class, policy number/name, member number, expiry
  date, co-pay % and medication co-pay % `Input`s; history `Table`. Entry points: pre-visit box, hub header file-type
  chip, patient edit page.
- **Insurance companies admin** (`pages/AdminInsuranceCompanies.tsx`): `Table`, add/edit `Modal`, active `Toggle`.
- **Visit page**: *Treatment finished* `Toggle` in the actions card (providers); category badge in the strip.
- **Booking dialog**: type pre-filled from the visit-category endpoint with a hint ("Follow-up — 2nd since 3 Oct").
- **People**: patient form gains *Nationality* (`Combobox` of countries EN/AR) and *Photo* (`FileTrigger`); user admin
  gains *Employee number*, *Default room* (`Select` of the branch's rooms) and *Photo*; *My profile* allows the
  user's own photo; organisation settings gain *Logo* and *Follow-up window (days)*.
