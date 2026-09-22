# Quickstart — 009 encounters

## Run

```powershell
docker compose up -d                      # postgres 5433 + redis 6379 (both required)
cd server
npm run prisma:migrate -- --name encounters   # first run only; later: npm run prisma:deploy
npm run seed                              # adds the default services, idempotent
npm test                                  # tests/encounters/* need Redis (REDIS_DB=1)
npm run lint; npm run build
cd ..\client; npm test; npm run lint; npm run build
```

Expected: server suites green including `tests/encounters/{create,workflow,diagnoses,procedures,listing}.test.ts`
and the extended `tests/rbac/matrix.test.ts`; client suites green including
`src/test/pages/{Encounter,Encounters}.test.tsx` and the unchanged guard tests
(`architecture`, `design-system`, `tokens`, `locales`).

## Manual walk-through (owner, `admin@clinic.com` / `password123`)

Prerequisite: a provider with a schedule (Admin → Users → *Schedule*) and a patient with allergies
recorded, so the alert banner has something to show.

1. **Start a visit** — *Appointments*: book an appointment for today, *Check in*, then *Start visit*.
   The appointment turns `in_progress` and the browser lands on `/encounters/<id>` with
   `ENC-00001` in the header.
2. **Alerts** — the patient's allergies / chronic conditions / medications appear as a danger banner at
   the top of the clinical screen (§21 Patient edge case 3); a patient flagged for repeat no-shows also
   shows the warning.
3. **Record the visit** — type a chief complaint and clinical notes → *Save*. Add a diagnosis
   ("Pulpitis", primary, moderate). Add a procedure: pick *Composite filling* from the service list —
   the name and price fill in — set quantity 2 and discount 50 and confirm the total shows 650.
4. **Price snapshot** — change the service price in the database
   (`docker exec -it clinic_postgres psql -U postgres -d clinic_system -c "UPDATE services SET price = 400 WHERE name = 'Composite filling'"`),
   reload the encounter: the recorded procedure still shows 350 / 650.
5. **Guard rails** — try a discount larger than the line total (inline field error), a tooth number of 99
   (field error), and cancel a procedure (it stays listed, greyed, `cancelled`).
6. **Follow-up** — tick *Follow-up needed*, pick a date two weeks out, save; *Book follow-up* opens the
   Appointments booking dialog with this patient and date preselected.
7. **Complete** — *Complete visit* → the encounter is read-only, the appointment on the calendar is
   `completed`, and the patient profile shows today's *Last visit* plus an `ENC-…` item in the timeline
   that links back to the encounter.
8. **Reopen** — as owner, *Reopen* on the completed encounter: it becomes editable again, the appointment
   returns to `in_progress`, and *Admin → Audit log* shows the update entry with the status diff.
9. **Walk-in** — *Patients* → a patient profile → *New encounter*: an encounter is created with no
   appointment; complete it, and confirm a second encounter can be created for the same patient today
   (§21 Encounter edge case 3).
10. **Scoping** — sign in as a doctor: *Visits* lists only their own encounters and opening another
    provider's encounter URL answers "not found"; sign in as a receptionist: no *Visits* item in the
    sidebar and `GET /api/v1/encounters` answers 403.
11. **Provider rule** — give an owner who has `is_provider = false` the encounter grant and try
    *Start visit* → 403 "only providers…" (rule 8).
12. **Arabic** — repeat steps 1–7 with العربية: every label, status badge, validation message and
    confirmation is translated; numbers, `ENC-…` and the tooth notation stay left-to-right.

## Reference

- Endpoint shapes and status codes: [contracts/endpoints.md](./contracts/endpoints.md)
- Columns, enums, indexes, transitions and locale keys: [data-model.md](./data-model.md)
- Why each design choice: [research.md](./research.md)
