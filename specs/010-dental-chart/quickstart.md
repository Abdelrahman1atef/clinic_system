# Quickstart: Dental Chart (Odontogram)

Validation guide for feature `010-dental-chart`. Contracts: [contracts/endpoints.md](./contracts/endpoints.md);
entities: [data-model.md](./data-model.md).

## Prerequisites

```powershell
docker compose up -d                     # postgres (5433) + redis (6379)
cd server; npm run prisma:deploy; npm run seed; npm run dev
cd client; npm run dev
```

Log in as `admin@clinic.com` (owner, provider) and as a seeded doctor, assistant and receptionist.

## Automated

```powershell
cd server; npm test -- tests/dental tests/rbac tests/encounters   # then the full suite: npm test
cd server; npm run lint; npm run build
cd client; npm test; npm run lint; npm run build
```

Expected: all green; `tests/rbac/matrix.test.ts` replays the two Dental Chart rows for all six roles.

## Manual scenarios

1. **Auto-creation (US1, SC-001)** — adult patient without a chart → book, check in, *Start visit*.
   Patient profile → *Dental chart* shows 32 teeth, all present. Repeat with a patient born < 12 years
   ago → 20 deciduous teeth (A–T in Universal mode).
2. **Manual init + conflict** — patient with no encounters → *Initialise chart* → chart appears;
   `POST /patients/:id/dental-chart` again → 409 with `dental_chart_id`.
3. **Status and conditions (US2)** — click tooth 30 → status *missing* → odontogram shows it missing.
   From an open encounter's *Dental chart* modal, add caries M+O moderate on tooth 14 → surfaces M and O
   turn red; the condition shows the encounter number. Try surface `I` on tooth 14 → field error.
4. **Procedure on a tooth (US3, SC-003)** — in the same encounter add "Composite filling", tooth 14,
   surfaces M/O, material composite, shade A2, tick the caries under *Resolves conditions* → tooth 14's
   history lists the filling; the caries is *treated* with a resolved time. Change the tooth to 15 → the
   entry moves. Cancel the procedure → history shows it cancelled; the marker disappears.
5. **Mixed dentition** — on an adult chart record a procedure on tooth 55 → a deciduous tooth record is
   added and holds the entry.
6. **Settings (US4)** — edit notes; switch a child chart to adult → 32 permanent teeth added, deciduous
   history still visible; toggle Universal/FDI → labels change and survive a reload.
7. **RBAC (§20)** — assistant: sees the odontogram, no edit controls, `PUT /teeth/:id` → 403.
   Receptionist: no dental section; any dental endpoint → 403.
8. **Arabic** — switch to العربية: all dental text translated; page chrome mirrors, tooth layout does not.
9. **Audit** — Admin → Audit log, filter `tooth_condition` / `dental_chart` / `tooth_procedure`: entries
   from steps 1–6 with before/after values.
10. **Surface picker (FR-024)** — *Add condition* on tooth 14: the dialog shows tooth 14's crown enlarged,
    B on top, L at the bottom, M on the **left** (tooth 14 is on the patient's left); click M and O →
    both zones highlight, *Whole tooth* un-presses; save → the odontogram colours M and O. Repeat on
    tooth 3 (patient's right) → M is on the **right**. Tooth 8 offers I (incisal) instead of O. With an
    active caries already on tooth 14, its zones show a faint red tint under the selection. Click
    *Whole tooth* → zones clear and the whole crown highlights; save → the whole tooth is coloured.
11. **Procedure form** — in an open encounter, *Add procedure*: no picker until a tooth number is typed;
    type 8 → incisor crown with I; pick I, change the tooth to 14 → I is dropped (not valid on a molar);
    pick M/O and save → tooth 14's history shows surfaces M, O.
12. **Edit condition (FR-025)** — tooth panel → *Edit* on the caries: type is read-only; change the
    surfaces to D only and severity to severe → the chart moves the colour to D; audit shows the diff.
    As an assistant the *Edit* action is absent.

## Amendment A — chart quick wins (FR-026–FR-031)

Prerequisites as above; run `npm run prisma:deploy` (or `prisma:migrate`) in `server/` so the
`tooth_condition_types` migration is applied.

13. **Palmer (FR-026)** — chart card → label mode *Palmer*: tooth 3 shows `6┘`, tooth 14 `└6`, tooth 19
    `┌6`, tooth 30 `6┐`; on a child chart tooth 51 shows `A┘`. Reload → Palmer is kept. Arabic → the
    brackets do not mirror.
14. **Summary (FR-027)** — mark tooth 1 missing, tooth 19 implant, add caries on teeth 3 and 14 →
    summary: present 30, missing 1, implants 1, teeth with open findings 2, *Caries · 2*. Mark one
    caries treated → *Caries · 1* without a page reload.
15. **Multi-select (FR-028)** — click tooth 3 → tooth panel. Ctrl-click 14 and 30 → selection card with
    3 teeth. Ctrl-click 14 again → 2 teeth. Keyboard: focus a tooth, Ctrl+Enter toggles it.
16. **Filters + bulk add (FR-028–FR-030, SC-008)** — *Clear*, press *Lower* then *Anterior* → the 6
    lower anterior teeth (22–27) are selected (a missing one would be skipped). *Add condition to
    selected* → *Calculus*, mild, inside the open encounter → all six show calculus; the selection
    clears; Audit log shows six `create tooth_condition` entries. As an assistant the card has no add
    action; `POST /dental-charts/:id/conditions/bulk` → 403.
17. **All-or-nothing (SC-009)** — send the bulk request with one tooth id from another patient's chart
    → 404 and no condition is created on any tooth.
18. **New condition types (FR-031)** — *Add condition* lists pulpitis, pulp necrosis, periapical lesion,
    root caries, attrition, abrasion, abfraction, calculus, discoloration, resorption, retained root, in
    English and Arabic; saving *Abfraction* on surface B of tooth 12 colours B.

## Amendment B — procedure kinds drawn on the chart (FR-032–FR-040)

Prerequisites as above; in `server/` run `npm run prisma:deploy` (applies
`<ts>_dental_procedure_kinds`) and `npm run seed` (kinds on the default services + 4 new services).
Contracts: [endpoints § Amendment B](./contracts/endpoints.md), [odontogram-work.md](./contracts/odontogram-work.md).

19. **Back-fill and catalogue (FR-034, FR-040)** — `GET /services` lists `dental_kind` (composite filling
    → `filling`, consultation → `null`) and the four new services; re-running the seed adds no
    duplicates. A tooth procedure recorded *before* the migration with the composite-filling service now
    reads kind *Filling* in the tooth history, and no tooth status changed.
20. **Kind picker (FR-033, FR-035)** — open visit → *Add procedure*: no kind picker until a valid tooth is
    typed; pick *Composite filling*, tooth 14 → kind *Filling*; switch to *Porcelain crown* → *Crown*;
    back to *Composite filling*, surfaces M+O, save → tooth 14's history shows *Filling*. Edit the
    procedure's notes only → kind unchanged.
21. **Drawing (FR-037)** — record *Porcelain crown* on 3, *Root canal treatment (molar)* on 19, a custom
    procedure with kind *Veneer* on 8; open *Dental chart*: 14 shows grey M+O fill under any red caries,
    3 a ring, 19 a pulp circle, 8 a buccal arc; hover 3 → tooltip ends with *Crown*; legend lists the
    new styles; a tooth with only a *Consultation*-type procedure (kind *Other*) keeps the blue dot.
22. **Bridge (FR-037)** — tooth 30 missing; record *Bridge unit* on 29 (abutment), on 30 with kind
    *Bridge pontic*, on 31 (abutment) → connectors 29–30 and 30–31, pontic drawn solid on 30 without the
    cross; 28 is not joined; nothing joins 16 and 17 (different arches).
23. **Extraction / implant (FR-039)** — record *Tooth extraction (simple)* on 2 → tooth 2 missing, Audit
    log shows `update tooth_record` with status present → missing; `PUT /procedures/:id
    { "status": "cancelled" }` → tooth 2 stays missing and the procedure's material/shade/kind are kept;
    set tooth 2 back to present by hand, edit that extraction's notes → it stays present. Record
    *Dental implant* on 2 → status implant, ring drawn. A filling never changes a status.
24. **Summary (FR-038)** — the summary's *Existing work* row matches the teeth (e.g. *Filling · 1*,
    *Crown · 1*, *Root canal · 1*, *Veneer · 1*, *Bridge abutment · 2*, *Bridge pontic · 1*, *Implant · 1*).
25. **Arabic** — kind names, picker, hints, legend and summary translated; the drawing, connectors and
    labels are not mirrored.
