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
# server (own database and Redis DB; one file at a time; TEST_DB_ROLE_PASSWORD keeps the shared roles on the dev password)
DATABASE_URL=…/clinic_system_039_test REDIS_DB=10 TEST_DB_ROLE_PASSWORD=clinic_app node --max-old-space-size=3072 node_modules/jest/bin/jest.js --maxWorkers=1 --forceExit tests/billing/checkin-payment.test.ts
cd client && npx vitest run src/test/components/appointments src/test/pages/AdminBillingSettings.test.tsx
```

## Gate results (2026-10-23, branch based on `chore/final-walk` 0876d43)

- **Server** (`clinic_system_039_test`, `REDIS_DB=10`, one jest process per file): 108 files — `appointments` (12),
  `cycle` (6), `billing` (24 incl. the new `checkin-payment`), `intake` (5), `reports` appointments / csv-export /
  dashboard / report-service / scopes / cache, `workspace` today-stats / visit-category / coverage, `rbac` (5),
  `architecture` (24), `migrations` (14), `encounters` create / workflow, `hub` (5), `follow-ups` (2), `cli` demo-clinic /
  demo-showcase, `locales` — **2 994 passed, 14 failed**. The 14 failures are `cli/demo-clinic` (5) and
  `cli/demo-showcase` (9), all `billing.payment_exceeds_balance` thrown by the demo builder itself
  (`src/cli/demo-clinic.ts` pays `Math.round(balance)` of a balance ending in .50 since commit 73cafc1 gave the demo a
  150 consultation fee) — independent of 039 (the demo books future days and loads no billing hooks, so no check-in
  waits at the desk). `workspace/visit-category` was red once for the new `checkin_payment_required` field; fixed, 44/44.
  Typecheck (src + tests) and lint clean (two older unused-import warnings in derm / lead).
- **Client**: 104 files / 992 tests (1 existing skip) — appointments, dashboard, intake, reports, patients, billing
  components, the Today / Appointments / dashboard / hub / reports / billing-settings pages, reports, api, layout,
  locales, tokens, design-system, architecture, gallery, permission labels. Typecheck and lint clean; `build:check` first
  download **265.2 / 267 KB** (base 264.1 — +1.1 KB; the let-in dialog is a lazy chunk).
- **Red run** (before the build): server suites failed to compile (`TRANSITIONS` had no `awaiting_payment`); client 27
  failing in the new and extended files, for the missing behaviour.
