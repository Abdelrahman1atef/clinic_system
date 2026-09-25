# Quickstart: Treatment Plans (011)

Validation guide. Contracts: [endpoints](./contracts/endpoints.md),
[clinical hooks](./contracts/clinical-hooks.md), [odontogram planned](./contracts/odontogram-planned.md);
model: [data-model.md](./data-model.md).

## Prerequisites

```powershell
docker compose up -d                       # postgres:15 (5433) + redis:7 (6379)
cd server; npm run prisma:deploy; npm run seed; npm run dev
cd client; npm run dev
```

The seed owner `admin@clinic.com` is not a provider. Before creating plans in the UI, mark a doctor user
(or the owner) as a provider under *Admin → Users*. Services with dental kinds come from the seed.

## Automated

```powershell
cd server; npm test -- tests/treatment-plans tests/rbac tests/dental tests/encounters tests/audit tests/locales
cd server; npm run lint; npm run build
cd client; npm test; npm run lint; npm run build
```

Expected: all suites green. The new `tests/treatment-plans/*` cover every US1–US7 scenario and edge case, the state
machines (every valid edge plus rejections), and the concurrency of two completions of one plan. The RBAC
replay covers the 17 new routes for 6 roles. The 010 dental and 009 encounter suites stay green (FR-031).

## Manual scenarios

1. **Build (US1)**: open a patient, *Treatment plans → New plan*. Add phases "Initial" and "Restorative".
   Add *Composite filling* on tooth 14 (M, O) with discount 50, which shows final 300. Add *Porcelain crown* on
   tooth 3 and a custom item without a service. Totals update after each step.
2. **Lifecycle (US2)**: *Present*, then *Accept* (verbal, note), and confirm prices are read-only. As a doctor,
   try to add an item and see "needs Owner/Admin approval". As the owner, add an item. Try to change a price
   and see "prices locked".
3. **Chart (US5)**: open the patient's dental chart and choose *Both*. Tooth 3 shows a dashed primary ring and
   tooth 14 a dashed M/O fill. Switch to *Planned*, reload, and it stays *Planned*. Open the chart as a user
   without plan access (a custom role): no selector and no planned marks.
4. **Visit (US3)**: start a visit for the patient. In *Add procedure*, pick *From treatment plan →
   TP-00001 · Composite filling · 14*. The fields pre-fill; save. The plan is now *In progress* with the filling
   completed. Record the crown and the custom item as well, and the plan becomes *Completed* with no step on
   the plan page. The chart now shows the existing filling and crown, with no planned marks.
5. **Correction (US3-6)**: cancel the crown procedure. The item reopens and the plan returns to *In
   progress*. The audit log shows the automatic changes.
6. **Amend (US6)**: amend the plan, change a price in the amendment, present and accept it. The original
   closes (completed, since items were done) and both pages link to each other.
7. **Selected teeth (US7)**: on the profile chart, Ctrl-click teeth 2, 3, 14 and 15, choose *Plan procedure →
   New plan "Sealants" → New phase → Fissure sealant*. This creates four items, one per tooth.
8. **Visibility (US4)**: as the receptionist, open the plans page and a plan. Everything is visible,
   including prices, and there are no write actions. The patient timeline shows the plan items.
9. **Arabic**: switch to العربية and repeat steps 1–4. Labels are translated, numbers and tooth notation
   stay LTR, and the chart is not mirrored.
