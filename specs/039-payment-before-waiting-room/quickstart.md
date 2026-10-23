# Quickstart: Payment Before the Waiting Room (039)

## Run

```bash
docker start clinic_postgres clinic_redis
cd server && npm run prisma:deploy && npm run dev        # dev database gets the two 039 migrations
cd client && npm run dev                                  # quick sign-in: receptionist, doctor, owner
```

As the owner: *Admin → Billing settings* — *Payment before the waiting room* is on, *Amount due* is *Full patient share*; give a
doctor a new-consultation fee (e.g. 200) in the provider fees table. Book a patient with that doctor for today.

## Verify (each maps to the spec)

| Scenario | Steps | Expected |
|---|---|---|
| US1 check-in | receptionist: dashboard → the patient's card → *Check in* | toast *… awaiting payment*; card under *At the desk — awaiting payment* with the time since arrival |
| US1 take payment | the same card → *Take payment* → *Issue and save payment* → *Close* | the card moves to *Waiting* (chip *Paid*); the doctor's *Start visit* works |
| US1 check in and pay | another booking → *Check in and pay* → *Issue and save payment* | same as above in one flow |
| US1 part payment | *Take payment* → pay 50 of 230 → *Close* | still awaiting (*Part paid*); pay the rest → *Waiting* |
| US2 any payment | owner: *Amount due* → *Any payment*, save; receptionist: pay 50 | the card moves to *Waiting* |
| US2 off | owner: switch *Payment before the waiting room* off | *Check in* goes straight to *Waiting* |
| US3 let in | awaiting card → *Let in without payment* → type a reason → *Let in* | the card is under *Waiting*; *Admin → Audit log* shows the appointment update with the reason |
| Walk-in | dashboard → *Walk-in* → patient → doctor (fee 200) | *Take the consultation fee now* ticked and locked; confirm → payment dialog; closing it leaves the patient awaiting |
| Calendar | *Appointments* → the awaiting block → dialog | status *Awaiting payment*, *Take payment*, *Let in without payment*, no *Check in* |
| Doctor | doctor: dashboard | the awaiting card is listed under *At the desk — awaiting payment*, no *Start visit* |
| Arabic | switch to العربية | *عند الاستقبال — بانتظار الدفع*, *بانتظار الدفع* everywhere |

## Tests

```bash
# server (own database and Redis DB; one file at a time; then `npm run db:roles` in the main tree)
DATABASE_URL=…/clinic_system_039_test REDIS_DB=10 node --max-old-space-size=3072 node_modules/jest/bin/jest.js --maxWorkers=1 --forceExit tests/billing/checkin-payment.test.ts
cd client && npx vitest run src/test/components/appointments src/test/pages/AdminBillingSettings.test.tsx
```

## Gate results

Recorded at the end of the feature.
