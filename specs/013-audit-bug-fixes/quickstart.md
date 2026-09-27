# Quickstart: Audit Bug Fixes (013)

This is the validation guide. Contracts: [endpoints](./contracts/endpoints.md), [UI](./contracts/ui.md). Model:
[data-model.md](./data-model.md). Decisions: [research.md](./research.md). Source of every ID:
`docs/audits/2026-09-27-step-audit.md`.

## Prerequisites

```powershell
docker compose up -d                       # postgres:15 (5433) + redis:7 (6379)
cd server; npm run prisma:deploy; npm run seed; npm run dev
cd client; npm run dev
```

- Record the row counts before and after the migration: `SELECT count(*) FROM patients;` and
  `SELECT count(*) FROM patients WHERE phone_normalized IS NULL;`. After the migration the counts are equal and no
  row has NULL, because every patient has a branch and every branch has a country.
- The seeded owner `admin@clinic.com` is **not** a provider. Use a doctor with *Provider* ticked to see visit
  actions.

## Automated

Run one server suite at a time. Parallel runs exhaust Postgres connections.

```powershell
cd server; npm test -- tests/patients tests/modules/patient tests/appointments tests/modules/branch-settings tests/audit tests/rbac tests/treatment-plans/items
cd server; npm test                         # full suite stays green
cd server; npm run lint; npm run build
cd client; npm test; npm run lint; npm run build
```

Key new and changed tests per ID:

| ID | Test |
|---|---|
| B007-2 | `server/tests/appointments/transitions.test.ts`: Scheduled → Checked-in 200; checking in from cancelled, no_show or checked_in is still 409. Client `Appointments.test.tsx`: the buttons follow `canTransition`. |
| B008-1 | `server/tests/patients/phone.test.ts`: `canonicalPhone` / `phoneSearchNeedle` tables and **SQL ↔ TS parity**. `timeline-duplicates.test.ts`: every format finds the patient; duplicates match across formats; `+20…` is not matched by `010…`. |
| B008-2 | `server/tests/modules/patient.test.ts`: an empty name gives 400 required; `phone: null` gives 400 (not 500); a spaced phone is accepted; the minor contact can't be cleared. Client `EditPatient.test.tsx`: fields are pre-filled, only changed fields are sent, and field errors are shown. |
| B008-4 | `timeline-duplicates.test.ts`: `status: 'all'` returns all three statuses; an omitted status gives active only; a bogus status gives 400. |
| K1 | `server/tests/audit/middleware.test.ts`: `POST /patients/search` writes no audit entry; `POST /patients` and `/documents/upload` are still creates. |
| B006-3 | `server/tests/modules/branch-settings.test.ts`: re-adding an inactive room's code gives 409 `room_code_inactive`; reactivating it gives 200. |
| B009-2 | `server/tests/rbac/middleware.test.ts`: a doctor's login has `scopes['encounters:update'] === 'own'` and an owner's has `'all'`. Client `Encounter.test.tsx`: a doctor sees no *Reopen*. |
| B010-1 | `client/src/test/components/dental/labels.test.ts`: round trip for 52 teeth × 3 modes (SC-005); FDI `24` → 12; Palmer `UL4` → 12; rejects. `Encounter.test.tsx`: with FDI mode, typing 24 sends `tooth_number: 12`. |
| B011-2 | `server/tests/treatment-plans/items.test.ts`: the over-total discount refusal carries `field: 'total_discount'`. |
| K2 | `client/src/test/ui/Toast.test.tsx`: a toast raised inside an open Modal is inside the dialog and dismissable. |
| B001-3 | `client/src/test/tokens.test.ts`: the new `bg-white` / bare `shadow` rules pass. |

## Manual walk-through (EN, then AR)

Sign in as the owner unless a step says otherwise.

1. **B007-1** — Patients → a patient → *Book appointment*. Slots are listed for the selected doctor without
   re-picking it.
2. **B007-2** — Book an appointment for today and leave it *Scheduled*. Open it → *Check in* → Checked-in.
3. **B008-1** — Register a patient with `+966 50 123 4567`. Search `0501234567`, `966501234567` and
   `050-123-4567`: each finds them. Register the same name with `0501234567`: the duplicate warning lists them.
4. **B008-2** — Profile → *Edit patient*. Add an allergy and fix the phone → save. The profile banners update, and
   *Admin → Audit log* shows one update with the diff.
5. **B009-1** — As a doctor, start a visit. Type notes, then add a diagnosis: the notes are still there. Complete
   the visit and reload: the notes are saved. On a new visit, type notes and click *Back*: the *Stay / Leave*
   prompt appears.
6. **B010-1** — On the chart, switch labels to FDI. In a visit → *Add procedure*, type `24`: the hint reads "Upper
   left first premolar". Save → the chart shows the procedure on FDI 24.
7. **B012-1** — Upload a valid JPEG together with a renamed `.exe` and a 25 MB file. The dialog stays open with
   per-file results, and *Retry failed* is not offered for those two. As a receptionist, upload a consent form:
   a toast names it.
8. **B009-6 / B009-7** — As the non-provider owner, no *Start visit*, *Walk-in visit* or *Complete visit* is
   offered. As the doctor, with a patient checked in to them today, the profile shows "Checked in HH:MM · Dr …"
   with *Start visit*.
9. **B007-3 / B007-4** — Appointments → View *List* → filter by one patient: only their appointments show. As the
   doctor, use *My schedule* to edit your own hours.
10. **B011-1…B011-4** — As the owner on an accepted plan: *Cancel item* on a row, with a confirmation. As the
    doctor: no *Cancel item*, no phase *Edit* or *Move*. On a draft plan, set the discount and move a phase down.
    From the profile, *View all plans* → the list is filtered to the patient.
11. **B006-*** — Branch settings: upcoming holidays first. Delete a room → *Show inactive* → *Reactivate*. The main
    branch's box is locked. In Arabic, the selector shows Arabic names.
12. **B003-1 / B004-* / B005-1** — Edit two roles without saving, switch between them (the edits are kept), then try
    to leave (the prompt appears). Audit log: the Description column, *History* on a patient entry, and filters in
    the address bar. Sidebar → *Sign out of all devices*.
13. **B002-1 / B001-1 / K3** — On the sign-in page with an English browser, switch to العربية. The dental condition
    list shows «التهاب دواعم السن».

Record the step counts for S007-2 (≤ 6), S009-6 (≤ 2) and S004-2 (≤ 1) (SC-010).
