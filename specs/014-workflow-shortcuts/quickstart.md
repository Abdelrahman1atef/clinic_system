# Quickstart — validating 014 Workflow Shortcuts

## Prerequisites

```powershell
docker compose up -d                       # postgres :5433 + redis :6379
cd server; npm run prisma:deploy           # applies <ts>_user_preferences
npm run dev                                # http://localhost:5000
cd ../client; npm run dev                  # http://localhost:5173
```

Sign in as the seeded owner (`admin@clinic.com`, seed password). Doctor/receptionist steps need those accounts.

## Automated checks

```powershell
cd server; npm test          # one run at a time (low memory): includes tests/users/preferences.test.ts
npm run lint; npm run build
cd ../client; npm test; npm run lint; npm run build
```

Expected: all green; gallery, tokens, locale parity and architecture guards pass.

## Migration rehearsal

1. Before: `select count(*) from users;` — note it.
2. `npm run prisma:deploy`. After: same count; `select count(*) from users where preferences is null;` → 0;
   `prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma
   --shadow-database-url <clinic_system_shadow>` → no difference.

## Manual walk-through (EN, then AR) — record the step counts

| # | Scenario (spec story) | Expected | Target |
|---|---|---|---|
| 1 | From Appointments, type `0500001111` in the header search, pick the result (US1) | Profile opens | S008-4 ≤ 2 |
| 2 | On a profile, click *Documents* in the section bar (US1) | Scrolls to documents; bar stays visible | S008-9 ≤ 1 |
| 3 | Dashboard → *New patient* → fill → *Register and book* (US1) | Booking dialog opens for the new patient; gender picked with one click | S008-1 ≤ 8 |
| 4 | Register a name/phone that exists → *Book for this patient* (US1) | Booking opens for the existing patient, same tab, nothing registered | S008-3 ≤ 1 |
| 5 | Chart: select a tooth → *Missing* (US2) | Saved at once with a toast; tooth stays selected; audit log has one tooth entry | S010-2a (4 teeth) ≤ 9 |
| 6 | Visits page as a provider (US2) | *Today* and *In progress* on; lists your open visits | S009-8 ≤ 2 |
| 7 | Book a patient with a completed visit (US3) | Type Follow-up; source = your last source; change source, book, reopen on another browser → same source | S007-1a ≤ 10 |
| 8 | Visit with no diagnosis → *Add diagnosis* (US3) | Type Primary | S009-3 ≤ 3 |
| 9 | Set chart notation to FDI, sign in on another browser (US3, FR-046) | FDI there too | — |
| 10 | Let the session expire on a profile (delete the tokens in dev tools), then sign in (US4) | Same profile; email pre-filled | S005-2 ≤ 2 |
| 11 | Booking with no free slot → *Add to waitlist* (US4) | Waitlist form pre-filled with patient, doctor, date | S007-7 ≤ 4 |
| 12 | Open an appointment of a patient with an allergy (US4) | Allergy alert and *Open profile* link | S008-5 ≤ 1 |
| 13 | Today's calendar → *Check in* on a Scheduled block (US5) | Checked in without opening the dialog | S007-4 ≤ 1 |
| 14 | Visit with an accepted plan → *Record* on an open item → *Save* (US5) | Procedure linked; item completes | S011-3 ≤ 2 |
| 15 | Documents: *Download* on a row; open a document and press → (US5) | File downloads; next document opens | S012-4 ≤ 2, S012-5 ≤ 7 |
| 16 | Profile → *Upload document* → pick an X-ray → chips *X-ray* → Shift-click teeth 13–15 → *Upload* (US5) | Uploaded, tagged 13–15; today's visit preselected if one is in progress | S012-1 ≤ 7, S012-2 ≤ 7 |
| 17 | Branch settings: click a branch row; add Chair 1 → *Save and add another* ×4 (US6) | Managed branch switches; Chair 2…5 pre-named | S006-6 ≤ 1, S006-5 ≤ 8 |
| 18 | Provider schedule: Sunday 09:00–13:00 + 16:00–20:00 → *Copy to other open days* → *Save* (US6) | Every open day has both ranges | S007-9 ≤ 8 |
| 19 | New plan → phase already there → inline *Add phase* → item *Save and add another* (US6) | Two phases, items added without reopening | S011-1 ≤ 28 |
| 20 | Arabic: header search, section bar, chips (keyboard ←/→), viewer arrows mirrored | Everything translated and mirrored | SC-006/007 |

Record each measured count next to its target in `docs/status-report.md` (SC-001).
