# Quickstart: Workflow Power Tools (015)

Validation guide — proves each story end to end and recounts the audit's steps. Contracts:
[endpoints](./contracts/endpoints.md), [ui](./contracts/ui.md); data: [data-model](./data-model.md).

## Prerequisites

```powershell
docker compose up -d
cd server; npm run prisma:deploy; npm run seed; npm run dev      # http://localhost:5000
cd client; npm run dev                                            # http://localhost:5173
```

Sign in as `admin@clinic.com` / `password123`. Seed data: one branch with working hours, at least two providers
(create a second doctor on Users if needed), a patient with an accepted-able plan, and a dental chart.

## Automated checks

```powershell
cd server; npm test -- tests/modules/branch-settings.test.ts tests/appointments tests/auth/reset.test.ts tests/modules/role.test.ts tests/dental/status-bulk.test.ts tests/treatment-plans/lifecycle.test.ts tests/documents/tooth-counts.test.ts tests/rbac tests/architecture
cd server; npm test; npm run lint; npm run build     # one Jest run at a time
cd client; npm test; npm run lint; npm run build
```

Migration rehearsal: `npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel
prisma/schema.prisma --shadow-database-url <clinic_system_shadow on 5433>` prints no difference.

## Manual walk (EN, then AR — layout mirrored, drag works in both)

| # | Story / step ID | Do | Expect (steps ≤) |
|---|---|---|---|
| 1 | US5 S006-1 | Branch settings → Sunday: add 09:00–13:00 and 16:00–21:00 → *Copy to…* Mon–Thu → Copy | Five days identical (≤ 16) |
| 2 | US5 S006-2 | Click 16:00–21:00 → end 22:00 → tick *Apply to every day* → Save | All five changed (≤ 5) |
| 3 | US5 S006-3 | Add holiday *Eid* 2026-03-20 → *To* 2026-03-23 → Save | Four holidays (≤ 6); repeat → clash names the dates |
| 4 | US5 S006-4b | Second branch → *Copy holidays from…* main → Copy | Upcoming + yearly copied (≤ 4) |
| 5 | US5 FR-021 | Add a holiday for tomorrow, open booking for tomorrow at once | No slots; calendar column shaded with the holiday name |
| 6 | US6 S005-3b | Forgot password → open the link → set a new password | Dashboard, signed in (≤ 6); other sessions ended |
| 7 | US6 S003-3b | Roles → New role *Lab Tech*, *Copy permissions from* Assistant → Create | Same grants and scopes (≤ 8) |
| 8 | US1 S007-1b | Book → returning patient → Dr X → *Next available* → Book | Date + slot set (≤ 8) |
| 9 | US1 S007-3 | Day calendar on an empty day | Every working doctor has a column; off-hours, breaks, past shaded; click a free cell → dialog pre-filled (≤ 5) |
| 10 | US1 S007-8 | Waitlist → *Book* on a waiting entry → pick slot → Book | Entry *Booked · APT-…* (≤ 3) |
| 11 | US1 S008-2 | Book → search an unknown name → *New patient* → 4 fields → Save | New patient selected, other fields kept |
| 12 | US2 S007-6 | Drag a 60-min 10:00 block to 10:30 → Confirm | Rescheduled (2); old one cancelled "rescheduled"; drag onto shaded time → nothing |
| 13 | US2 | As a doctor: drag own block to another doctor's column | Not accepted; own column works |
| 14 | US3 S010-2b | Profile chart → select 1, 16, 17, 32 → *Missing* | Four teeth missing (≤ 7), selection kept, 4 audit entries |
| 15 | US3 S010-3 | Visit → chart → tooth with caries on O → *Treat* → Save | Procedure pre-filled; caries treated (≤ 6) |
| 16 | US3 S011-4 | Profile chart → one tooth → *Plan procedure* | Planning dialog for that tooth (≤ 5) |
| 17 | US3 S012-12 | Upload an X-ray tagged 30 → open chart | Tooth 30 marked; its panel lists the X-ray first (≤ 3) |
| 18 | US4 S011-2 | Plan → Accept → *Signed* → pick file → Accept | Plan accepted, consent form filed, *Signed form* link (≤ 6) |
| 19 | US4 S012-8/9 | Documents → *Archive* on a row → *Undo* | Archived then restored (2 / 1) |

Record the recount per step ID in `docs/status-report.md` §4.
