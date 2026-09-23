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
