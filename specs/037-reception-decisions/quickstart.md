# Quickstart: Reception Decisions (037)

## Run

```bash
docker start clinic_postgres clinic_redis
cd server && npm run prisma:deploy && npm run dev        # dev database gets 20261023100000_front_desk
cd client && npm run dev                                  # quick sign-in: receptionist, doctor, accountant, owner
```

Set a provider's fees in *Admin → Billing settings* (new consultation 200, follow-up 0).

## Verify (each maps to the spec)

| Scenario | Steps | Expected |
|---|---|---|
| US1 Check in and pay | receptionist: book the patient today with the doctor → dashboard card → *Check in and pay* → *Pay* | card *Paid*; doctor's card *Paid*; *My income* +200 |
| US1 no double charge | doctor: start, complete with no procedure | no new invoice; visit billing *Invoiced (paid)* |
| US1 procedures | complete another visit with a priced procedure | completion draft with the procedure only |
| US1 free follow-up | book a follow-up (fee 0) | only *Check in*; no chip |
| US2 walk-in | dashboard → *Walk-in* → patient → doctor → keep the box → confirm | card under *Waiting*; payment dialog with the fee *(amended 2026-11-06, DOC-02: superseded in part by MVP v1.37 §8 rule 23 and 039 - `POST /appointments/walk-in` books the current minute, and the card may land under *Awaiting payment* when rule 22 applies, `server/src/modules/appointment/appointment.routes.ts:35-36`)* |
| US2 register | *Add patient* → *Register and check in* | walk-in dialog for the new patient |
| US3 doctor's list | doctor → *Invoices* | check-in and own plan invoices listed, no payment rows |
| US4 discount | receptionist → payment dialog on a draft → no *Discount*; owner grants *Invoices — Discount* to Receptionist → field shown; set max 10 % → 15 % refused | as stated |
| US5 ID | add insurance to a patient without ID → ID fields in the dialog → save | coverage + ID saved; cash coverage needs none |
| US6 history | open a visit of a patient with 4 earlier visits | 2 rows + *Show more (2)* |

## Tests

```bash
# server (own database and Redis DB; one file at a time for big folders)
DATABASE_URL=…/clinic_system_037_test REDIS_DB=8 node --max-old-space-size=3072 node_modules/jest/bin/jest.js --maxWorkers=1 --forceExit tests/billing/checkin-invoice.test.ts
cd client && npx vitest run src/test/components/appointments src/test/pages/Today.checkin.test.tsx
```
