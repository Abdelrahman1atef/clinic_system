# Quickstart: Front-Desk Intake (020)

A validation walk for the finished feature. Contracts are in [contracts/endpoints.md](./contracts/endpoints.md) and
[contracts/ui.md](./contracts/ui.md); the data is in [data-model.md](./data-model.md).

## Prerequisites

```powershell
docker compose up -d
cd server; npm run prisma:deploy; npm run seed; npm run dev      # API on the lane's port
cd client; npm run dev
```

Users: the seeded owner (`admin@clinic.com`), plus one doctor, one assistant, one receptionist and one accountant
in the same branch. One active patient.

## Automated checks

```powershell
cd server; npx jest --runInBand --forceExit
cd client; npm test; npm run lint; npm run build
```

All suites are green, including `tests/intake`, `tests/follow-ups`, `tests/migrations/visit-intake-grants.test.ts`
and the two matrix tests.

## Walk (in English, then repeat steps 1–4 and 8 in Arabic)

1. **Record at the desk (US1)**. As the receptionist, book the patient for today and check them in. Open the
   appointment, choose *Record intake*, type all nine values and save.
   - Expected: the *Intake* section shows the values with units and the body-mass index. The save took under 90 s.
2. **Refused values**. Edit the intake and type a pulse of 900, then a diastolic above the systolic.
   - Expected: each field shows its message with the range; nothing is saved.
3. **Receptionist stays out of the visit**. As the receptionist, open `/encounters` and a visit URL.
   - Expected: redirected to the dashboard; the API answers 403.
4. **The doctor sees it (US2)**. As the doctor, start the visit from the appointment.
   - Expected: *Complaint* shows the *Intake* card with the same values and no extra click; *Summary* has an
     *Intake* row with *Go to step*.
5. **Correction from both sides**. As the doctor, edit the temperature in the visit. As the receptionist, reopen the
   appointment and correct the weight.
   - Expected: each side sees the other's change after a reload. The audit log shows a `visit_intake` create and
     two updates with the old and new values, and no appointment update.
6. **Visit without an appointment**. As the doctor, start a walk-in visit from the patient file and record an
   intake in *Complaint*. As the assistant, open that in-progress visit and edit the intake.
   - Expected: both saves work. The visit has no step ticked by the intake and no warning for it.
7. **Read-only after completion**. Complete the visit from step 4 with *Follow-up needed* and a date next week.
   - Expected: the intake is read-only in the visit and on the appointment.
8. **Follow-ups (US3)**. As the receptionist, open *Follow-ups*.
   - Expected: a row for the patient with the provider, date, note and *Not booked*. No diagnosis or note of the
     visit is shown.
   - Choose *Book follow-up*, pick a slot and book (3 clicks). Back on *Follow-ups* the row shows *Booked* with
     the date; with *Not booked* on, the row is gone.
9. **Scopes**. As the doctor, *Follow-ups* lists only their own patients. As the assistant and the accountant, the
   nav entry is missing and `/follow-ups` redirects.
10. **Patient file link (US4)**. In the intake dialog, follow *Patient file*, add an allergy in the new tab and
    return.
    - Expected: the typed intake values are still in the dialog; the allergy shows in the patient alerts of the
      next visit.
11. **Upgrade rehearsal**. On a copy of the development database from before this feature, run
    `npm run prisma:deploy` twice.
    - Expected: system roles hold the two new grants per data-model *Permissions*; custom roles hold neither; the
      second run changes nothing.
