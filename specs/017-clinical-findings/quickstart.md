# Quickstart: Clinical Findings (017)

This checks the feature end to end. See [contracts/endpoints.md](./contracts/endpoints.md) and
[contracts/ui.md](./contracts/ui.md) for the details.

## Prerequisites

```powershell
docker compose up -d
cd server; npm run prisma:migrate   # applies <ts>_clinical_findings (schema + permission data step)
npm run seed; npm run dev          # seed + boot seed the catalogue for every organisation
cd client; npm run dev
```

Before release, the owner reviews the Arabic names of the seeded catalogue on the admin page (step 1) and notes the
review in `docs/status-report.md`.

## Automated

```powershell
cd server; npx jest --runInBand --forceExit tests/clinical-catalog tests/encounters tests/rbac tests/architecture tests/shared
cd client; npm test; npm run lint; npm run build
```

**Migration rehearsal**, on a copy of the dev DB with an existing organisation:
- `permissions` has the 3 new pairs;
- the Admin, Doctor and Assistant system roles hold their defaults (Doctor `record_findings` = `own`);
- existing `diagnoses` rows have `kind = diagnosis`, `certainty = NULL` and their `type` unchanged.

## Manual walk (EN, then AR)

1. **Catalogue** (admin). Open *Clinical catalogue*. The ICD-10-CM K00–K14 entries are listed with English and
   Arabic names. Add the clinic entry "Dentin hypersensitivity / حساسية العاج" (symptom, synonyms "sensitivity",
   "حساسية"). Deactivate one seeded entry. (US4)
2. **Search** (doctor, in-progress visit). In *Findings*:
   - Type "k02"; caries codes appear.
   - Type "اسنان"; entries named with "أسنان" appear.
   - Type "decay"; the synonym matches.
   - The deactivated entry never appears.
   (FR-004, SC-002)
3. **Diagnose**. Pick "K02.52".
   - It lands under *Diagnoses* as primary, with certainty *confirmed*.
   - Switch certainty to *Suspected* with one click.
   - Add "K04.01" as secondary.
   - Type "odd finding" and choose *Add "odd finding" as free text*.
   (US1, SC-001)
4. **Teeth and chart**.
   - On K02.52, press *Pick on chart* and choose 36 and 46.
   - Press *Add to chart*. The chart now shows active caries on 36 and 46, linked to this visit.
   - Record "K08.409 partial loss of teeth" on 18 and press *Add to chart*. Tooth 18 becomes *missing*.
   - With a primary tooth on an adult-only chart, *Add to chart* names the missing tooth and adds nothing.
   (US3, SC-005)
5. **Chronic**. Record the chronic condition "E11.9".
   - The visit alert banner and the patient profile show "Type 2 diabetes mellitus without complications / …".
   - Recording it again adds nothing.
   - Removing the finding leaves the patient list unchanged.
   - The audit log shows a patient *update* with before and after lists, made by the doctor.
   (US2, SC-004)
6. **Assistant**. Sign in as an assistant.
   - *Visits* lists the in-progress visits of the branch.
   - Open one. The findings search offers *Symptoms* and *Signs* only. Add "Pain on biting".
   - *Complete visit*, *Add procedure*, notes save and diagnoses are not offered.
   - A completed visit's link gives "not found".
   (SC-008)
7. **Snapshot**. As admin, edit the Arabic name of K02.52. The visit from step 3 still shows the old names.
   (SC-006)
8. **Timeline**. The patient timeline's visit entry reads "Visit V-… — Dental caries…" in English, with the Arabic
   name in Arabic.
9. **Arabic**. Switch to العربية. Every new label is translated, the search and lists mirror, and codes stay
   left-to-right.
